import { ERROR_CODES, NexaError } from '@nexa/shared-types'
import type { FetchLike } from '@nexa/work-mcp-servers'
import type { TokenProvider } from './auth.js'

/** Host cố định (D4): không cấu hình được, nên không có đường nào để token tới host khác. */
export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0'
const DEFAULT_TIMEOUT_MS = 30_000
/** Trần chờ theo `Retry-After`: lâu hơn thì báo lỗi thay vì giữ lượt chat. */
const MAX_RETRY_AFTER_MS = 10_000

export interface GraphClientOptions {
  readonly tokens: TokenProvider
  readonly fetch: FetchLike
  /** IANA, ví dụ "Asia/Ho_Chi_Minh" — Graph trả giờ lịch theo múi này (`Prefer: outlook.timezone`). */
  readonly timeZone: string
  readonly timeoutMs?: number
  readonly sleep?: (ms: number) => Promise<void>
}

export type GraphQuery = Readonly<Record<string, string | number>>

/**
 * Client Microsoft Graph v1.0 (D4, biện pháp ADR-0008): chỉ HTTPS tới đúng một host, không follow
 * redirect, header `Authorization` dựng lại mỗi request từ token lấy im lặng và không bao giờ log.
 *
 * Lời gọi READ gặp 429/503 được thử lại MỘT lần theo `Retry-After`. Lời gọi ghi không bao giờ tự thử
 * lại — gửi mail hai lần tệ hơn báo lỗi một lần.
 */
export class GraphClient {
  private readonly opts: GraphClientOptions

  constructor(opts: GraphClientOptions) {
    this.opts = opts
  }

  get(
    path: string,
    query?: GraphQuery,
    extraHeaders?: Record<string, string>,
  ): Promise<Record<string, unknown>> {
    return this.send('GET', graphUrl(path, query), undefined, extraHeaders, true)
  }

  post(path: string, body: unknown): Promise<Record<string, unknown>> {
    return this.send('POST', graphUrl(path), body, undefined, false)
  }

  private async send(
    method: 'GET' | 'POST',
    url: string,
    body: unknown,
    extraHeaders: Record<string, string> | undefined,
    mayRetry: boolean,
  ): Promise<Record<string, unknown>> {
    const token = await this.opts.tokens.getAccessToken()
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
      accept: 'application/json',
      prefer: `outlook.timezone="${this.opts.timeZone}"`,
      ...extraHeaders,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    let response: Awaited<ReturnType<FetchLike>>
    let text: string
    try {
      response = await this.opts.fetch(url, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'manual',
        signal: controller.signal,
      })
      text = await response.text()
    } catch {
      throw new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, {
        safeDetail: controller.signal.aborted ? 'graph request timed out' : 'graph network error',
      })
    } finally {
      clearTimeout(timer)
    }

    const status = response.status
    if ((status === 429 || status === 503) && mayRetry) {
      const wait = retryAfterMs(response.headers?.get('retry-after') ?? null)
      if (wait !== null) {
        await (this.opts.sleep ?? defaultSleep)(wait)
        return this.send(method, url, body, extraHeaders, false)
      }
    }
    if (status >= 200 && status < 300) {
      if (text.trim() === '') return {}
      try {
        const parsed: unknown = JSON.parse(text)
        return typeof parsed === 'object' && parsed !== null
          ? (parsed as Record<string, unknown>)
          : {}
      } catch {
        throw new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, {
          safeDetail: 'graph returned non-JSON',
        })
      }
    }
    throw graphError(status, text)
  }
}

export function graphUrl(path: string, query?: GraphQuery): string {
  const qs =
    query === undefined
      ? ''
      : Object.entries(query)
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
          .join('&')
  return `${GRAPH_BASE}/${path.replace(/^\/+/, '')}${qs === '' ? '' : `?${qs}`}`
}

function retryAfterMs(header: string | null): number | null {
  const seconds = Number(header ?? '1')
  if (!Number.isFinite(seconds) || seconds < 0) return null
  const ms = seconds * 1000
  return ms > MAX_RETRY_AFTER_MS ? null : ms
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

/** Chỉ mã lỗi Graph (`error.code`) vào `safeDetail`; `error.message` có thể chứa địa chỉ mail. */
function graphError(status: number, text: string): NexaError {
  let code = ''
  try {
    const parsed = JSON.parse(text) as { error?: { code?: unknown } }
    code = typeof parsed.error?.code === 'string' ? parsed.error.code : ''
  } catch {
    // body không phải JSON — chỉ dùng status
  }
  const detail = `graph HTTP ${String(status)}${code === '' ? '' : ` ${code}`}`
  if (status >= 300 && status < 400) {
    return new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, {
      safeDetail: `${detail}: redirect refused`,
    })
  }
  if (status === 401) return new NexaError(ERROR_CODES.M365_AUTH_REQUIRED, { safeDetail: detail })
  if (status === 403) {
    return new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, {
      safeDetail: `${detail}: lacks permission`,
      retryable: false,
    })
  }
  return new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, { safeDetail: detail })
}
