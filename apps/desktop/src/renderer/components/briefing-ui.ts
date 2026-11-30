import type {
  BriefingAgendaEventView,
  BriefingAttentionItemView,
  BriefingGroupName,
  BriefingItemView,
  BriefingReasonView,
  BriefingSourceStateView,
  BriefingSourceName,
  BriefingSourceStatusName,
  DailyBriefingView,
} from '@nexa/shared-types/renderer'

/** Tên nguồn trong câu thông báo — một chỗ duy nhất đặt tên. */
const SOURCE_NAMES: Readonly<Record<BriefingSourceName, string>> = {
  commitment: 'cam kết',
  redmine: 'Redmine',
  sdp: 'ServiceDesk Plus',
  calendar: 'lịch Outlook',
  mail: 'Outlook',
  teams: 'Teams',
}

/**
 * Copy cho bản tin (openspec `add-daily-briefing`).
 *
 * Main gửi enum và timestamp; câu chữ tiếng Việt dựng ở đây. Một trạng thái chỉ được viết ở đúng
 * một chỗ, nên không có hai tầng cùng đặt tên cho một tình huống.
 */

export const BRIEFING_GROUP_LABELS: Readonly<Record<BriefingGroupName, string>> = {
  overdue: 'Quá hạn',
  due_today: 'Đến hạn hôm nay',
  due_this_week: 'Trong 7 ngày tới',
  in_progress: 'Đang làm',
}

export const BRIEFING_GROUP_TONES: Readonly<Record<BriefingGroupName, string>> = {
  overdue: 'overdue',
  due_today: 'soon',
  due_this_week: 'soon',
  in_progress: 'normal',
}

/** Lý do một mục có mặt, nói bằng ngày và trạng thái — không bằng điểm ưu tiên. */
export function describeBriefingReason(reason: BriefingReasonView): string {
  const days = reason.days
  if (days === null) return 'Chưa đặt hạn'

  if (reason.kind === 'check_in_due') {
    return days < 0
      ? `Đã tới lúc check-in từ ${String(-days)} ngày trước`
      : 'Đến lúc check-in hôm nay'
  }
  if (days < 0) return `Quá hạn ${String(-days)} ngày`
  if (days === 0) return 'Đến hạn hôm nay'
  if (days === 1) return 'Đến hạn ngày mai'
  return `Còn ${String(days)} ngày`
}

/**
 * Ngày hết hạn, nói bằng mốc tuyệt đối.
 *
 * Bổ cho `describeBriefingReason`: câu kia nói khoảng cách ("Quá hạn 3 ngày"), câu này nói chính
 * xác ngày nào — người dùng cần cả hai để xếp việc trong tuần.
 *
 * `null` khi mục chưa đặt hạn, để giao diện im lặng thay vì hiện một nhãn hạn rỗng. Không suy ra
 * hạn từ `at`: với cam kết `at` có thể đang là lịch check-in.
 */
export function formatBriefingDueDate(item: BriefingItemView): string | null {
  if (item.dueAt === null) return null
  const date = new Date(item.dueAt)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export interface BriefingSourceNotice {
  readonly tone: 'info' | 'warning'
  readonly message: string
  /** Có mời người dùng thử lại hay không — chỉ với hỏng hóc tạm thời. */
  readonly canRetry: boolean
}

/**
 * Nguồn nào không có dữ liệu, và vì sao.
 *
 * `null` nghĩa là nguồn chạy bình thường. Mọi nhánh còn lại đều phải NÓI RA lý do: im lặng ở đây
 * chính là cách một nguồn hỏng bị đọc nhầm thành "hôm nay không có việc".
 */
export function describeBriefingSource(
  source: BriefingSourceStateView,
): BriefingSourceNotice | null {
  return noticeFor(source.status, SOURCE_NAMES[source.source])
}

function noticeFor(status: BriefingSourceStatusName, what: string): BriefingSourceNotice | null {
  if (status === 'ok') return null

  const notices: Readonly<Record<BriefingSourceStatusName, BriefingSourceNotice | null>> = {
    ok: null,
    empty: null,
    disabled_by_policy: {
      tone: 'info',
      message: `Việc từ ${what} đang tắt theo chính sách của tổ chức.`,
      canRetry: false,
    },
    not_configured: {
      tone: 'info',
      message: `Chưa kết nối ${what}, nên bản tin chưa có việc từ đó.`,
      canRetry: false,
    },
    unauthenticated: {
      tone: 'warning',
      message: `${what} từ chối đăng nhập hiện tại. Kiểm tra lại kết nối trong Cài đặt.`,
      canRetry: false,
    },
    unavailable: {
      tone: 'warning',
      message: `Không lấy được việc từ ${what} lúc này.`,
      canRetry: true,
    },
    error: {
      tone: 'warning',
      message: `${what} trả về dữ liệu không đọc được, nên bản tin đang thiếu phần đó.`,
      canRetry: true,
    },
  }

  return notices[status]
}

const M365_SOURCES: readonly BriefingSourceName[] = ['calendar', 'mail', 'teams']

export interface BriefingSourceNoticeRow {
  readonly key: string
  /** `m365` khi ba nguồn Microsoft 365 được gộp thành một dòng. */
  readonly source: BriefingSourceName | 'm365'
  readonly status: BriefingSourceStatusName
  readonly notice: BriefingSourceNotice
}

/**
 * Các dòng thông báo nguồn hỏng trên Hôm nay. Lịch, mail và Teams cùng đi qua một kết nối Microsoft
 * 365, nên khi cả ba hỏng CÙNG một lý do thì nói một lần. Lý do khác nhau thì giữ từng dòng — gộp
 * lúc đó sẽ giấu mất nguồn nào đang hỏng vì sao.
 */
export function briefingSourceNotices(
  sources: readonly BriefingSourceStateView[],
): BriefingSourceNoticeRow[] {
  const broken = sources.filter(isBriefingSourceBroken)
  const m365 = broken.filter((s) => M365_SOURCES.includes(s.source))
  const collapse =
    m365.length === M365_SOURCES.length && m365.every((s) => s.status === m365[0]?.status)

  const rows: BriefingSourceNoticeRow[] = []
  let m365Shown = false
  for (const source of broken) {
    const inM365 = M365_SOURCES.includes(source.source)
    if (collapse && inM365) {
      if (m365Shown) continue
      m365Shown = true
      const notice = noticeFor(source.status, 'Microsoft 365')
      if (notice !== null) rows.push({ key: 'm365', source: 'm365', status: source.status, notice })
      continue
    }
    const notice = describeBriefingSource(source)
    if (notice !== null) {
      rows.push({ key: source.source, source: source.source, status: source.status, notice })
    }
  }
  return rows
}

/**
 * Tách dòng báo nguồn thành hai loại. `problems` là nguồn đang hỏng hoặc bị chặn, hiện từng dòng
 * ở đầu bản tin. `unconfigured` là nguồn người dùng chưa từng kết nối, gom thành một dòng ở cuối.
 * Chưa kết nối là trạng thái bình thường, không được đứng chắn trước việc thật.
 */
export function partitionBriefingNotices(rows: readonly BriefingSourceNoticeRow[]): {
  problems: BriefingSourceNoticeRow[]
  unconfigured: BriefingSourceNoticeRow[]
} {
  const isUnconfigured = (row: BriefingSourceNoticeRow): boolean =>
    row.status === 'not_configured' && row.source !== 'commitment'
  return {
    problems: rows.filter((row) => !isUnconfigured(row)),
    unconfigured: rows.filter(isUnconfigured),
  }
}

/**
 * Câu gom các nguồn chưa kết nối, nêu tên từng nguồn: "Chưa kết nối Redmine và ServiceDesk Plus
 * nên bản tin chưa có việc từ các nguồn này." `null` khi không có nguồn nào.
 */
export function unconfiguredSummary(rows: readonly BriefingSourceNoticeRow[]): string | null {
  const names = rows.map((row) =>
    row.source === 'm365' ? 'Microsoft 365' : SOURCE_NAMES[row.source],
  )
  if (names.length === 0) return null
  const last = names[names.length - 1] as string
  const joined = names.length === 1 ? last : `${names.slice(0, -1).join(', ')} và ${last}`
  const from = names.length === 1 ? 'nguồn này' : 'các nguồn này'
  return `Chưa kết nối ${joined} nên bản tin chưa có việc từ ${from}.`
}

/** `true` khi một nguồn im lặng vì hỏng chứ không phải vì hết việc. */
export function isBriefingSourceBroken(source: BriefingSourceStateView): boolean {
  return source.status !== 'ok' && source.status !== 'empty'
}

export function formatBriefingTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
}

/**
 * Mã của mục ở hệ thống gốc (`#501`), hoặc `null` với cam kết. Tên hệ thống đã nằm ở tiêu đề khu,
 * nên dòng này chỉ còn mã để người dùng đối chiếu.
 */
export function briefingItemReference(item: BriefingItemView): string | null {
  return item.source === 'commitment' ? null : item.reference
}

/** Nhãn nút mở mục ở hệ thống gốc. */
export function briefingItemOpenLabel(item: BriefingItemView): string {
  return item.source === 'sdp' ? 'Mở trên ServiceDesk Plus' : 'Mở trên Redmine'
}

/**
 * Câu nói rõ phạm vi bản tin. Nhãn "chưa gồm lịch họp" chỉ còn khi nguồn lịch không chạy được
 * (spec briefing-work-sources) — khi lịch ok/rỗng thì khối lịch họp đã tự nói.
 */
export function briefingScopeNote(sources: readonly BriefingSourceStateView[]): string {
  const calendar = sources.find((s) => s.source === 'calendar')
  const base = 'Tổng hợp từ cam kết trong Nexa, việc được giao trên Redmine và ServiceDesk Plus'
  if (calendar !== undefined && !isBriefingSourceBroken(calendar)) {
    return `${base}, cùng lịch họp, mail và chat Teams cần chú ý.`
  }
  return `${base}. Chưa gồm lịch họp — Nexa chưa đọc được lịch Outlook của bạn.`
}

/** "09:00–09:15" theo giờ máy, hoặc "Cả ngày". Graph đã trả giờ theo múi giờ máy. */
export function formatAgendaTime(event: BriefingAgendaEventView): string {
  if (event.allDay) return 'Cả ngày'
  const hhmm = (value: string | null): string | null =>
    value !== null && /T\d{2}:\d{2}/.test(value) ? value.slice(11, 16) : null
  const start = hhmm(event.start)
  const end = hhmm(event.end)
  if (start === null) return '—'
  return end === null ? start : `${start}–${end}`
}

export function attentionKicker(item: BriefingAttentionItemView): string {
  const where = item.source === 'mail' ? 'Mail' : 'Teams'
  return item.from === null ? where : `${where} · ${item.from}`
}

/** "còn 7 mail nữa" — phần vượt trần được nói ra, không im lặng bỏ. */
export function attentionTruncatedNote(source: BriefingSourceStateView | undefined): string | null {
  if (source === undefined || source.truncatedCount <= 0) return null
  const what = source.source === 'mail' ? 'mail' : 'cuộc chat'
  return `Còn ${String(source.truncatedCount)} ${what} nữa.`
}

// ── Bản tin chia theo hệ thống ───────────────────────────────────────────

/**
 * Hệ thống hiển thị trên Hôm nay. Lịch, mail và Teams gộp thành Microsoft 365 vì cùng một kết nối;
 * ba nguồn việc còn lại mỗi nguồn một khu. Thứ tự là thứ tự hiển thị: lịch họp hôm nay đứng trước
 * vì nó gắn với giờ cụ thể, rồi tới việc.
 */
export type BriefingSystem = 'm365' | 'commitment' | 'redmine' | 'sdp'
export const BRIEFING_SYSTEMS: readonly BriefingSystem[] = ['m365', 'commitment', 'redmine', 'sdp']

export const BRIEFING_SYSTEM_LABELS: Readonly<
  Record<BriefingSystem, { readonly name: string; readonly description: string }>
> = {
  m365: { name: 'Microsoft 365', description: 'Lịch họp, mail và chat Teams hôm nay' },
  commitment: { name: 'Cam kết trong Nexa', description: 'Việc bạn đã nhận sẽ làm' },
  redmine: { name: 'Redmine', description: 'Issue đang được giao cho bạn' },
  sdp: { name: 'ServiceDesk Plus', description: 'Yêu cầu hỗ trợ được giao cho bạn' },
}

/**
 * - `ok`: có dữ liệu. `empty`: chạy bình thường nhưng không có gì.
 * - `problem`: có nguồn hỏng hoặc bị chặn — KHÔNG được đọc thành "không có việc".
 * - `not_configured`: người dùng chưa kết nối; không có khu riêng, chỉ có ô tổng quan mời thiết lập.
 */
export type BriefingSystemState = 'ok' | 'empty' | 'problem' | 'not_configured'

export interface BriefingSystemGroup {
  readonly group: BriefingGroupName
  readonly items: readonly BriefingItemView[]
}

export interface BriefingSystemView {
  readonly system: BriefingSystem
  readonly state: BriefingSystemState
  /** Dòng báo nguồn hỏng của riêng hệ thống này. */
  readonly problems: readonly BriefingSourceNoticeRow[]
  /** Việc của hệ thống, giữ nguyên nhóm và thứ tự main đã chốt. Rỗng với Microsoft 365. */
  readonly groups: readonly BriefingSystemGroup[]
  readonly itemCount: number
  readonly overdueCount: number
  /** Chỉ Microsoft 365. */
  readonly agendaCount: number
  readonly attentionCount: number
}

const SYSTEM_SOURCES: Readonly<Record<BriefingSystem, readonly BriefingSourceName[]>> = {
  m365: M365_SOURCES,
  commitment: ['commitment'],
  redmine: ['redmine'],
  sdp: ['sdp'],
}

function systemOfNotice(row: BriefingSourceNoticeRow): BriefingSystem {
  if (row.source === 'm365' || M365_SOURCES.includes(row.source)) return 'm365'
  return row.source as BriefingSystem
}

/**
 * Tách bản tin thành từng hệ thống. Hàm thuần: không đổi mục nào thuộc nhóm nào hay thứ tự của
 * chúng — chỉ lọc theo nguồn, nên mỗi mục vẫn xuất hiện đúng một lần.
 */
export function briefingSystems(briefing: DailyBriefingView): BriefingSystemView[] {
  const problems = partitionBriefingNotices(briefingSourceNotices(briefing.sources)).problems
  return BRIEFING_SYSTEMS.map((system) => {
    const sources = briefing.sources.filter((s) => SYSTEM_SOURCES[system].includes(s.source))
    const groups =
      system === 'm365'
        ? []
        : briefing.groups
            .map((g) => ({ group: g.group, items: g.items.filter((i) => i.source === system) }))
            .filter((g) => g.items.length > 0)
    const itemCount = groups.reduce((sum, g) => sum + g.items.length, 0)
    const agendaCount = system === 'm365' ? briefing.agenda.length : 0
    const attentionCount = system === 'm365' ? briefing.attention.length : 0
    const own = problems.filter((row) => systemOfNotice(row) === system)

    const state: BriefingSystemState =
      sources.length > 0 && sources.every((s) => s.status === 'not_configured')
        ? 'not_configured'
        : own.length > 0
          ? 'problem'
          : itemCount + agendaCount + attentionCount === 0
            ? 'empty'
            : 'ok'

    return {
      system,
      state,
      problems: own,
      groups,
      itemCount,
      overdueCount: groups.find((g) => g.group === 'overdue')?.items.length ?? 0,
      agendaCount,
      attentionCount,
    }
  })
}

/** Dòng số liệu chính trên ô tổng quan: "3 việc", "2 cuộc họp · 4 cần chú ý". */
export function briefingSystemHeadline(view: BriefingSystemView): string {
  if (view.state === 'not_configured') return 'Chưa kết nối'
  if (view.system === 'm365') {
    return `${String(view.agendaCount)} cuộc họp · ${String(view.attentionCount)} cần chú ý`
  }
  return `${String(view.itemCount)} việc`
}

/** Dòng trạng thái dưới số liệu. Lỗi luôn được nói ra, không im lặng thành "không có việc". */
export function briefingSystemStatus(view: BriefingSystemView): {
  readonly tone: 'danger' | 'warning' | 'muted' | 'success'
  readonly text: string
} {
  if (view.state === 'not_configured') return { tone: 'muted', text: 'Bấm để thiết lập' }
  if (view.state === 'problem') {
    const blocked = view.problems.every((row) => row.status === 'disabled_by_policy')
    return { tone: 'warning', text: blocked ? 'Tắt theo chính sách' : 'Đang thiếu dữ liệu' }
  }
  if (view.overdueCount > 0) {
    return { tone: 'danger', text: `${String(view.overdueCount)} quá hạn` }
  }
  if (view.state === 'empty') {
    return { tone: 'muted', text: view.system === 'm365' ? 'Không có gì hôm nay' : 'Không có việc' }
  }
  return { tone: 'success', text: 'Đã cập nhật' }
}

/** Phần việc vượt trần, theo nhóm. Main không ghi phần bị cắt thuộc hệ thống nào, nên nói theo nhóm. */
export function briefingTruncationNotes(briefing: DailyBriefingView): string[] {
  return briefing.groups
    .filter((g) => g.truncatedCount > 0)
    .map(
      (g) =>
        `Còn ${String(g.truncatedCount)} việc “${BRIEFING_GROUP_LABELS[g.group]}” nữa chưa hiển thị.`,
    )
}
