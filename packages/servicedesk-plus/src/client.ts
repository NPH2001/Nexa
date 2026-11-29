import { ERROR_CODES, NexaError } from '@nexa/shared-types'
import type { FetchLike } from '@nexa/work-mcp-servers'

export type { FetchLike }

export interface SdpClientOptions {
  /** URL máy chủ đã qua `validateBaseUrl` (HTTPS + allowlist) khi lưu kết nối. */
  readonly baseUrl: string
  /** Đọc PAT từ secure storage NGAY trước mỗi request; không field nào giữ nó. */
  readonly authToken: () => string
  readonly fetch: FetchLike
  readonly timeoutMs?: number
}

/** Header nhận PAT của REST API v3 on-prem. Tên header cũng nằm trong danh sách che của redactor. */
export const SDP_AUTH_HEADER = 'authtoken'
const SDP_ACCEPT = 'application/vnd.manageengine.sdp.v3+json'
const DEFAULT_TIMEOUT_MS = 30_000

/**
 * `status_code` của SDP v3 khi PAT không hợp lệ. Câu trả lời mẫu (bản on-prem 14.x):
 *   {"response_status":{"status_code":4000,"messages":[{"status_code":4002,"message":"UNAUTHORISED"}]}}
 * ⚠️ Chưa đối chiếu với máy chủ của tổ chức — câu hỏi mở Q3 của change.
 */
const AUTH_STATUS_CODES = new Set([4002])

/**
 * Client REST API v3 của ServiceDesk Plus on-prem (openspec `connect-microsoft-365-and-sdp`, D7).
 *
 * Tham số đi qua `input_data` (JSON): query string với GET, form body với POST/PUT. Không follow
 * redirect — một máy chủ bị chiếm có thể chuyển hướng request kèm PAT sang host khác (ADR-0008).
 */
export class SdpClient {
  private readonly opts: SdpClientOptions
  private readonly base: string

  constructor(opts: SdpClientOptions) {
    this.opts = opts
    this.base = opts.baseUrl.replace(/\/+$/, '')
  }

  get baseUrl(): string {
    return this.base
  }

  get(path: string, inputData?: unknown): Promise<Record<string, unknown>> {
    const query =
      inputData === undefined ? '' : `?input_data=${encodeURIComponent(JSON.stringify(inputData))}`
    return this.send('GET', `${path}${query}`)
  }

  post(path: string, inputData: unknown): Promise<Record<string, unknown>> {
    return this.send('POST', path, inputData)
  }

  put(path: string, inputData: unknown): Promise<Record<string, unknown>> {
    return this.send('PUT', path, inputData)
  }

  private async send(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    inputData?: unknown,
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    const headers: Record<string, string> = {
      [SDP_AUTH_HEADER]: this.opts.authToken(),
      accept: SDP_ACCEPT,
    }
    let body: string | undefined
    if (inputData !== undefined) {
      headers['content-type'] = 'application/x-www-form-urlencoded'
      body = `input_data=${encodeURIComponent(JSON.stringify(inputData))}`
    }

    let status: number
    let text: string
    try {
      const response = await this.opts.fetch(`${this.base}/api/v3/${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
        redirect: 'manual',
        signal: controller.signal,
      })
      status = response.status
      text = await response.text()
    } catch (error) {
      // Không biết request đã tới máy chủ hay chưa ⇒ mã "có thể đã chạy" (uncertain với tool ghi).
      throw new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, {
        safeDetail: controller.signal.aborted
          ? 'ServiceDesk Plus timed out'
          : 'ServiceDesk Plus unreachable',
        cause: error,
      })
    } finally {
      clearTimeout(timer)
    }

    if (status >= 300 && status < 400) {
      throw new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, {
        safeDetail: `ServiceDesk Plus redirected (http ${String(status)}); redirects are refused`,
        retryable: false,
      })
    }
    const parsed = parseBody(text)
    if (status === 401 || hasAuthStatus(parsed)) {
      throw new NexaError(ERROR_CODES.SDP_AUTH_FAILED, { safeDetail: `http ${String(status)}` })
    }
    if (status === 403) {
      // PAT hợp lệ nhưng technician thiếu quyền cho thao tác này — KHÔNG bắt nhập lại PAT.
      throw new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, {
        safeDetail: 'ServiceDesk Plus account lacks permission (http 403)',
        retryable: false,
      })
    }
    if (status < 200 || status >= 300 || parsed === null) {
      throw new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, {
        safeDetail: `ServiceDesk Plus failed (http ${String(status)})`,
        retryable: status >= 500,
      })
    }
    return parsed
  }
}

function parseBody(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** `response_status` có thể là object hoặc mảng object tuỳ endpoint. */
function hasAuthStatus(body: Record<string, unknown> | null): boolean {
  if (body === null) return false
  const raw = body['response_status']
  const statuses = Array.isArray(raw) ? raw : [raw]
  return statuses.some((s) => {
    if (typeof s !== 'object' || s === null) return false
    const messages = (s as Record<string, unknown>)['messages']
    return (
      Array.isArray(messages) &&
      messages.some((m) => {
        if (typeof m !== 'object' || m === null) return false
        const record = m as Record<string, unknown>
        return (
          AUTH_STATUS_CODES.has(Number(record['status_code'])) ||
          /^unauthori[sz]ed$/i.test(String(record['message'] ?? ''))
        )
      })
    )
  })
}
