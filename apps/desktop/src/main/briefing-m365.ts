import {
  ERROR_CODES,
  NexaError,
  type BriefingAgendaEventView,
  type BriefingAttentionItemView,
  type BriefingSourceStatusName,
} from '@nexa/shared-types'
import { asRecord } from '@nexa/atlassian-mcp-manager'
import {
  buildEventRange,
  compactEvent,
  type GraphClient,
  type M365Session,
} from '@nexa/microsoft-graph'

/**
 * Nguồn Microsoft 365 của bản tin (openspec `connect-microsoft-365-and-sdp`, spec briefing-work-sources).
 *
 * Truy vấn cố định do file này dựng — không tham số nào đi từ renderer hay model vào. Không bao giờ
 * ném: mọi hỏng hóc thành một trạng thái nguồn có tên. Mục mail/Teams chỉ mang metadata (người gửi,
 * tiêu đề/tên chat, thời điểm, link) — KHÔNG mang nội dung tin nhắn.
 */

export const BRIEFING_ATTENTION_LIMIT = 20
export const BRIEFING_AGENDA_LIMIT = 30
const FETCH_LIMIT = 50

export interface BriefingAgendaResult {
  readonly status: BriefingSourceStatusName
  readonly events: readonly BriefingAgendaEventView[]
  readonly truncatedCount: number
  readonly fetchedAt: string | null
}

export interface BriefingAttentionResult {
  readonly status: BriefingSourceStatusName
  readonly items: readonly BriefingAttentionItemView[]
  readonly truncatedCount: number
  readonly fetchedAt: string | null
}

export interface BriefingM365Options {
  readonly session: M365Session | null
  /** Cờ đọc tương ứng (`outlookRead` cho lịch/mail, `teamsRead` cho Teams). */
  readonly enabled: boolean
  readonly now: () => Date
  /** Ngày địa phương `YYYY-MM-DD` của bản tin. */
  readonly localDate: string
}

/** Vì sao nguồn chưa gọi được Graph; `null` = gọi được. */
function gate(opts: BriefingM365Options): BriefingSourceStatusName | null {
  if (!opts.enabled) return 'disabled_by_policy'
  if (opts.session === null) return 'not_configured'
  const { state, errorCode } = opts.session.auth.status
  switch (state) {
    case 'connected':
      return null
    case 'unauthenticated':
      return 'unauthenticated'
    case 'error':
      return errorCode === undefined ? 'unavailable' : statusForCode(errorCode)
    default:
      // not_configured, unsupported_platform, disconnected, connecting: chưa có phiên để dùng.
      return 'not_configured'
  }
}

function statusForCode(code: string): BriefingSourceStatusName {
  switch (code) {
    case ERROR_CODES.M365_AUTH_REQUIRED:
    case ERROR_CODES.M365_CONSENT_REQUIRED:
      return 'unauthenticated'
    case ERROR_CODES.M365_POLICY_BLOCKED:
      return 'disabled_by_policy'
    case ERROR_CODES.M365_NOT_CONFIGURED:
    case ERROR_CODES.M365_UNSUPPORTED_PLATFORM:
      return 'not_configured'
    case ERROR_CODES.UPSTREAM_UNAVAILABLE:
      return 'unavailable'
    default:
      return 'error'
  }
}

export function statusForM365Error(error: unknown): BriefingSourceStatusName {
  return error instanceof NexaError ? statusForCode(error.code) : 'error'
}

function list(body: Record<string, unknown>): Record<string, unknown>[] {
  const value = body['value']
  return (Array.isArray(value) ? value : []).map((v) => asRecord(v) ?? {})
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/** Chỉ link https của Graph; main còn kiểm host Microsoft lần nữa trước khi mở. */
function httpsUrl(value: unknown): string | null {
  const url = str(value)
  return url !== null && url.startsWith('https://') ? url : null
}

async function run<T extends { status: BriefingSourceStatusName }>(
  opts: BriefingM365Options,
  empty: Omit<T, 'status'>,
  fetch: (graph: GraphClient) => Promise<T>,
): Promise<T> {
  const blocked = gate(opts)
  if (blocked !== null || opts.session === null) {
    return { ...empty, status: blocked ?? 'not_configured' } as T
  }
  try {
    return await fetch(opts.session.graph)
  } catch (error) {
    return { ...empty, status: statusForM365Error(error) } as T
  }
}

/** Sự kiện chưa huỷ từ 00:00 đến 24:00 hôm nay theo giờ máy, sắp theo giờ bắt đầu. */
export function fetchBriefingAgenda(opts: BriefingM365Options): Promise<BriefingAgendaResult> {
  const empty = { events: [], truncatedCount: 0, fetchedAt: null }
  return run<BriefingAgendaResult>(opts, empty, async (graph) => {
    const body = await graph.get('me/calendarView', buildEventRange(opts.localDate, opts.localDate))
    const events = list(body)
      .map(compactEvent)
      .filter((e) => e['cancelled'] !== true)
      .map((e): BriefingAgendaEventView => ({
        id: String(e['id'] ?? ''),
        subject: str(e['subject']) ?? '(Không có tiêu đề)',
        start: str(e['start']),
        end: str(e['end']),
        allDay: e['all_day'] === true,
        location: str(e['location']),
        online: e['online'] === true,
      }))
      .sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''))
    const kept = events.slice(0, BRIEFING_AGENDA_LIMIT)
    return {
      status: kept.length === 0 ? 'empty' : 'ok',
      events: kept,
      truncatedCount: events.length - kept.length,
      fetchedAt: opts.now().toISOString(),
    }
  })
}

/** Inbox, chưa đọc, nhận trong 24 giờ, quan trọng cao hoặc đã gắn cờ. */
export function fetchBriefingMail(opts: BriefingM365Options): Promise<BriefingAttentionResult> {
  const empty = { items: [], truncatedCount: 0, fetchedAt: null }
  return run<BriefingAttentionResult>(opts, empty, async (graph) => {
    const since = new Date(opts.now().getTime() - 24 * 3_600_000).toISOString()
    // Lọc "quan trọng hoặc gắn cờ" phía client: Graph từ chối nhiều tổ hợp $filter + $orderby trên
    // messages ("InefficientFilter"), còn hai điều kiện này rẻ để lọc trên 50 mail.
    const body = await graph.get('me/mailFolders/inbox/messages', {
      $filter: `receivedDateTime ge ${since} and isRead eq false`,
      $orderby: 'receivedDateTime desc',
      $select: 'id,subject,from,receivedDateTime,importance,flag,webLink',
      $top: FETCH_LIMIT,
    })
    const matched = list(body).filter(
      (m) => m['importance'] === 'high' || asRecord(m['flag'])?.['flagStatus'] === 'flagged',
    )
    const items = matched.slice(0, BRIEFING_ATTENTION_LIMIT).map((m): BriefingAttentionItemView => {
      const address = asRecord(asRecord(m['from'])?.['emailAddress'])
      return {
        id: `mail:${String(m['id'] ?? '')}`,
        source: 'mail',
        title: str(m['subject']) ?? '(Không có tiêu đề)',
        from: str(address?.['name']) ?? str(address?.['address']),
        at: str(m['receivedDateTime']),
        url: httpsUrl(m['webLink']),
      }
    })
    return {
      status: items.length === 0 ? 'empty' : 'ok',
      items,
      truncatedCount: matched.length - items.length,
      fetchedAt: opts.now().toISOString(),
    }
  })
}

/** Chat 1-1/nhóm có tin chưa đọc mà tin cuối không phải của tôi. */
export function fetchBriefingTeams(opts: BriefingM365Options): Promise<BriefingAttentionResult> {
  const empty = { items: [], truncatedCount: 0, fetchedAt: null }
  return run<BriefingAttentionResult>(opts, empty, async (graph) => {
    const me = str((await graph.get('me', { $select: 'id' }))['id'])
    const body = await graph.get('me/chats', {
      $expand: 'members,lastMessagePreview',
      $orderby: 'lastMessagePreview/createdDateTime desc',
      $top: FETCH_LIMIT,
    })
    const matched = list(body).filter((chat) => {
      if (chat['chatType'] !== 'oneOnOne' && chat['chatType'] !== 'group') return false
      const last = asRecord(chat['lastMessagePreview'])
      const lastAt = str(last?.['createdDateTime'])
      const fromId = str(asRecord(asRecord(last?.['from'])?.['user'])?.['id'])
      const readAt = str(asRecord(chat['viewpoint'])?.['lastMessageReadDateTime'])
      // Không có viewpoint thì không biết đã đọc chưa — bỏ, thà thiếu còn hơn báo động giả.
      if (lastAt === null || readAt === null || fromId === null || fromId === me) return false
      return Date.parse(lastAt) > Date.parse(readAt)
    })
    const items = matched
      .slice(0, BRIEFING_ATTENTION_LIMIT)
      .map((chat): BriefingAttentionItemView => {
        const last = asRecord(chat['lastMessagePreview'])
        const others = (Array.isArray(chat['members']) ? chat['members'] : [])
          .map((m) => asRecord(m) ?? {})
          .filter((m) => m['userId'] !== me)
          .map((m) => str(m['displayName']))
          .filter((n): n is string => n !== null)
        return {
          id: `teams:${String(chat['id'] ?? '')}`,
          source: 'teams',
          title: str(chat['topic']) ?? (others.join(', ') || 'Chat Teams'),
          from: str(asRecord(asRecord(last?.['from'])?.['user'])?.['displayName']),
          at: str(last?.['createdDateTime']),
          url: httpsUrl(chat['webUrl']),
        }
      })
    return {
      status: items.length === 0 ? 'empty' : 'ok',
      items,
      truncatedCount: matched.length - items.length,
      fetchedAt: opts.now().toISOString(),
    }
  })
}
