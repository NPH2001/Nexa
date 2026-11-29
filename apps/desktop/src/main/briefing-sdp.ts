import { ERROR_CODES, type BriefingSourceStatusName } from '@nexa/shared-types'
import type { BriefingIssueInput } from '@nexa/daily-briefing'
import { asRecord } from '@nexa/atlassian-mcp-manager'
import { buildRequestSearch, sdpListInfo, type SdpSession } from '@nexa/servicedesk-plus'
import type { Logger } from '@nexa/observability'

/**
 * Nguồn ServiceDesk Plus của bản tin: request đang mở có technician là tài khoản đã cấu hình. Đi vào
 * `buildBriefing` như issue Redmine nên chia nhóm theo hạn (`due_by_time`) cùng một luật.
 */

export const BRIEFING_SDP_LIMIT = 50

export interface BriefingSdpResult {
  readonly status: BriefingSourceStatusName
  readonly requests: readonly BriefingIssueInput[]
  readonly truncatedCount: number
  readonly fetchedAt: string | null
}

/** `{ value: "<epoch ms>" }` của SDP → ISO. */
function sdpTime(value: unknown): string | null {
  const ms = Number(asRecord(value)?.['value'])
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null
}

function nameOf(value: unknown): string | null {
  const name = asRecord(value)?.['name']
  return typeof name === 'string' && name.trim() !== '' ? name.trim() : null
}

export function parseBriefingRequests(body: Record<string, unknown>): {
  readonly requests: BriefingIssueInput[]
  readonly truncatedCount: number
} {
  const raw = Array.isArray(body['requests']) ? body['requests'] : []
  const requests: BriefingIssueInput[] = []
  for (const entry of raw) {
    const r = asRecord(entry)
    const id = String(r?.['id'] ?? '')
    const subject = typeof r?.['subject'] === 'string' ? r['subject'].trim() : ''
    if (r === null || !/^\d+$/.test(id) || subject === '') continue
    requests.push({
      key: `#${id}`,
      summary: subject,
      statusName: nameOf(r['status']) ?? 'Không rõ trạng thái',
      dueAt: sdpTime(r['due_by_time']),
      updatedAt:
        sdpTime(r['last_updated_time']) ?? sdpTime(r['created_time']) ?? new Date(0).toISOString(),
    })
  }
  const { total } = sdpListInfo(body)
  return { requests, truncatedCount: Math.max(0, (total ?? raw.length) - requests.length) }
}

function statusForCode(code: string | undefined): BriefingSourceStatusName {
  switch (code) {
    case ERROR_CODES.SDP_AUTH_FAILED:
      return 'unauthenticated'
    case ERROR_CODES.SDP_CONFIG_REQUIRED:
    case ERROR_CODES.SDP_ACCOUNT_NOT_FOUND:
      return 'not_configured'
    case ERROR_CODES.UPSTREAM_UNAVAILABLE:
    case undefined:
      return 'unavailable'
    default:
      return 'error'
  }
}

export async function fetchBriefingSdp(opts: {
  readonly session: SdpSession | null
  readonly enabled: boolean
  readonly logger: Logger
  readonly now: () => Date
}): Promise<BriefingSdpResult> {
  const empty = { requests: [], truncatedCount: 0, fetchedAt: null } as const
  if (!opts.enabled) return { ...empty, status: 'disabled_by_policy' }
  if (opts.session === null) return { ...empty, status: 'not_configured' }
  const technician = opts.session.technician
  if (technician === undefined)
    return { ...empty, status: statusForCode(opts.session.unavailableCode) }

  const started = Date.now()
  try {
    const body = await opts.session.client.get(
      'requests',
      buildRequestSearch({
        technicianId: technician.id,
        onlyOpen: true,
        rowCount: BRIEFING_SDP_LIMIT,
      }),
    )
    const { requests, truncatedCount } = parseBriefingRequests(body)
    opts.logger.info('briefing-sdp-fetched', {
      requestCount: requests.length,
      truncatedCount,
      durationMs: Date.now() - started,
    })
    return {
      status: requests.length === 0 ? 'empty' : 'ok',
      requests,
      truncatedCount,
      fetchedAt: opts.now().toISOString(),
    }
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined
    const status = statusForCode(code ?? 'UNKNOWN')
    // Chỉ mã lỗi; tiêu đề ticket không vào log.
    opts.logger.warn('briefing-sdp-failed', {
      status,
      code: code ?? 'UNKNOWN',
      durationMs: Date.now() - started,
    })
    return { ...empty, status }
  }
}
