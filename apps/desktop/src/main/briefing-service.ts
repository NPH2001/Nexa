import { buildBriefing, type Briefing, type BriefingCommitmentInput } from '@nexa/daily-briefing'
import type {
  BriefingCaseView,
  BriefingGroupView,
  BriefingItemView,
  BriefingSourceStateView,
  DailyBriefingView,
} from '@nexa/shared-types'
import type { Commitment } from '@nexa/shared-types'
import type { CommitmentRepository } from '@nexa/local-store'
import type { Logger } from '@nexa/observability'
import type { AppSettings, BriefingSourceStatusName, McpToolSource } from '@nexa/shared-types'
import { redmineIssueUrl } from '@nexa/work-mcp-servers'
import { sdpRequestUrl, type SdpSession } from '@nexa/servicedesk-plus'
import type { M365Session } from '@nexa/microsoft-graph'
import { fetchBriefingIssues, type BriefingRedmineResult } from './briefing-redmine.js'
import { fetchBriefingSdp, type BriefingSdpResult } from './briefing-sdp.js'
import {
  fetchBriefingAgenda,
  fetchBriefingMail,
  fetchBriefingTeams,
  type BriefingAgendaResult,
  type BriefingAttentionResult,
} from './briefing-m365.js'
import {
  buildSummaryPrompt,
  summarizeBriefing,
  type BriefingSummaryDeps,
} from './briefing-summary.js'

/**
 * Bản tin công việc cá nhân (openspec `add-daily-briefing`).
 *
 * Bề mặt CHỈ ĐỌC: service này không tạo, sửa, hoàn thành hay xoá cam kết, không sinh check-in, và
 * không gọi tool ghi nào. Vì thế nó không chạm Confirmation Guard — không có gì để xác nhận.
 *
 * Cache nằm trong RAM theo `profile + ngày địa phương`, không xuống SQLite: nội dung Redmine là dữ
 * liệu tạm, một bản sao trên đĩa là một bản sao phải mã hoá, phải purge và phải giải thích.
 *
 * Chỉ NGUỒN Redmine và đoạn dẫn được cache; phần dựng bản tin (projection) đọc lại cam kết/hồ sơ
 * từ DB mỗi lần (openspec `connect-today-commitments-and-cases`, D5). Nhờ vậy một mutation cục
 * bộ hiện ngay trên Hôm nay mà không gọi lại Redmine, và một lần dựng bắt đầu trước mutation
 * vẫn đọc dữ liệu mới vì cam kết được đọc SAU khi chờ Redmine.
 */

/** Chỉ việc đang chạy mới lên bản tin. `paused` là việc người dùng đã chủ động gác lại. */
const BRIEFING_COMMITMENT_STATUSES = new Set(['active', 'blocked'])

/**
 * Hỏng tạm thời thì KHÔNG cache.
 *
 * Cache một lần Redmine chết nghĩa là người dùng phải bấm Làm mới bằng tay mới thoát khỏi nó, cho
 * tới hết ngày. Các trạng thái còn lại (`not_configured`, `disabled_by_policy`, `unauthenticated`)
 * thì ngược lại: chúng chỉ đổi khi người dùng đi sửa cấu hình, và lúc đó cache đã bị dọn theo
 * `settings:update` rồi — thử lại mỗi lần mở Today chỉ tốn một lời gọi vô ích.
 */
const TRANSIENT_SOURCE_STATUSES = new Set(['unavailable', 'error'])

/**
 * Trần thời gian của MỖI nguồn. Nguồn chậm thành `unavailable` thay vì giữ cả bản tin: Graph treo
 * không được làm mất phần SDP và cam kết (spec briefing-work-sources).
 */
const SOURCE_TIMEOUT_MS = 20_000

interface SourceResults {
  readonly redmine: BriefingRedmineResult
  readonly sdp: BriefingSdpResult
  readonly calendar: BriefingAgendaResult
  readonly mail: BriefingAttentionResult
  readonly teams: BriefingAttentionResult
}

type SourceKey = keyof SourceResults

/**
 * Mail và chat Teams đổi trong ngày; bản cache của chúng chỉ sống 15 phút. Các nguồn còn lại (việc
 * được giao, lịch họp) vẫn cache theo ngày — Làm mới tường minh vẫn bỏ được mọi cache.
 */
export const ATTENTION_CACHE_TTL_MS = 15 * 60_000
const SHORT_LIVED_SOURCES: ReadonlySet<SourceKey> = new Set(['mail', 'teams'])

/** Cache từng nguồn riêng: nguồn hỏng tạm thời được thử lại, nguồn khác vẫn dùng bản đã có. */
interface CachedSource {
  readonly localDate: string
  readonly results: Partial<SourceResults>
  /** Thời điểm (ms) từng nguồn được lấy về. */
  readonly cachedAt: Partial<Record<SourceKey, number>>
}

function withTimeout<T extends { status: BriefingSourceStatusName }>(
  promise: Promise<T>,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), SOURCE_TIMEOUT_MS)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** Đoạn dẫn gắn với đúng danh sách mục đã sinh ra nó; danh sách đổi thì đoạn dẫn cũ bị bỏ. */
interface CachedSummary {
  readonly input: string
  readonly summary: DailyBriefingView['summary']
}

export interface DailyBriefingDeps {
  readonly profileId: string
  readonly commitments: CommitmentRepository
  /**
   * Tên hồ sơ theo id. Chỉ được gọi khi BA Workbench bật; ném lỗi thì mục cam kết vẫn hiện,
   * ngữ cảnh hồ sơ thành `unavailable`.
   */
  readonly caseTitles: () => ReadonlyMap<string, string>
  readonly settings: () => AppSettings
  readonly redmine: () => Pick<McpToolSource, 'callTool'> | null
  readonly redmineBaseUrl: () => string | null
  readonly sdp: () => SdpSession | null
  readonly m365: () => M365Session | null
  readonly summary: Omit<BriefingSummaryDeps, 'enabled' | 'logger'>
  readonly logger: Logger
  readonly now?: () => Date
  /** Lệch múi giờ tính bằng phút, dương về phía đông. Mặc định đọc từ đồng hồ máy. */
  readonly timeZoneOffsetMinutes?: () => number
}

/** `reference` có dạng `#123`; không đọc được id thì không có liên kết. */
function issueUrl(baseUrl: string | null, reference: string): string | null {
  if (baseUrl === null) return null
  return redmineIssueUrl(baseUrl, reference.replace(/^#/, '')) ?? null
}

function sdpUrl(session: SdpSession | null, reference: string): string | null {
  if (session === null) return null
  return sdpRequestUrl(session.client.baseUrl, reference.replace(/^#/, '')) ?? null
}

export class DailyBriefingService {
  private source: CachedSource | null = null
  private summary: CachedSummary | null = null
  private readonly log: Logger
  private readonly now: () => Date

  constructor(private readonly deps: DailyBriefingDeps) {
    this.log = deps.logger.child({ module: 'daily-briefing' })
    this.now = deps.now ?? (() => new Date())
  }

  /** Bản tin cho hôm nay; dùng lại snapshot Redmine nếu vẫn cùng ngày địa phương. */
  async get(): Promise<DailyBriefingView> {
    return this.build()
  }

  /** Làm mới tường minh: bỏ cache và gọi lại nguồn. */
  async refresh(): Promise<DailyBriefingView> {
    this.invalidate()
    return this.build()
  }

  /** Cache mất theo tiến trình; hàm này để đổi cấu hình không phải chờ sang ngày mới. */
  invalidate(): void {
    this.source = null
    this.summary = null
  }

  private offsetMinutes(): number {
    if (this.deps.timeZoneOffsetMinutes !== undefined) return this.deps.timeZoneOffsetMinutes()
    // `getTimezoneOffset` trả số phút UTC-so-với-địa-phương (VN = -420), nên phải đảo dấu.
    return -this.now().getTimezoneOffset()
  }

  private localDate(): string {
    const shifted = this.now().getTime() + this.offsetMinutes() * 60_000
    return new Date(shifted).toISOString().slice(0, 10)
  }

  private loadCommitments(): Commitment[] {
    return this.deps.commitments
      .list(this.deps.profileId, { includeCompleted: false })
      .filter((commitment) => BRIEFING_COMMITMENT_STATUSES.has(commitment.status))
  }

  private toBriefingInput(commitments: readonly Commitment[]): BriefingCommitmentInput[] {
    return commitments.map((commitment) => ({
      id: commitment.id,
      title: commitment.title,
      nextAction: commitment.nextAction,
      status: commitment.status,
      dueAt: commitment.dueAt,
      checkInAt: commitment.checkInAt,
      sourceConversationId: commitment.sourceConversationId,
      updatedAt: commitment.updatedAt,
    }))
  }

  /** Khoá `commitment:<id>` của bản tin → ngữ cảnh hồ sơ. Cờ BA tắt thì không có gì. */
  private loadCaseContext(
    commitments: readonly Commitment[],
    baWorkbench: boolean,
  ): ReadonlyMap<string, BriefingCaseView> {
    const linked = commitments.filter((commitment) => commitment.caseId !== null)
    if (!baWorkbench || linked.length === 0) return new Map()

    let titles: ReadonlyMap<string, string> | null
    try {
      titles = this.deps.caseTitles()
    } catch {
      // Không ghi câu lỗi: nó có thể mang tên hồ sơ. Chỉ đếm.
      this.log.warn('briefing-case-context-unavailable', { linkedCount: linked.length })
      titles = null
    }

    const context = new Map<string, BriefingCaseView>()
    for (const commitment of linked) {
      const caseId = commitment.caseId as string
      const title = titles?.get(caseId)
      context.set(
        `commitment:${commitment.id}`,
        title === undefined
          ? { id: caseId, title: null, status: 'unavailable' }
          : { id: caseId, title, status: 'ok' },
      )
    }
    return context
  }

  private fetchSource<K extends SourceKey>(
    key: K,
    settings: AppSettings,
  ): Promise<SourceResults[K]> {
    const unavailable = { status: 'unavailable' as const, fetchedAt: null, truncatedCount: 0 }
    const m365 = {
      session: this.deps.m365(),
      now: this.now,
      localDate: this.localDate(),
    }
    const fetchers: { readonly [P in SourceKey]: () => Promise<SourceResults[P]> } = {
      redmine: () =>
        withTimeout(
          fetchBriefingIssues({
            redmine: this.deps.redmine(),
            redmineReadEnabled: settings.features.redmineRead,
            logger: this.log,
            now: this.now,
          }),
          { ...unavailable, issues: [] },
        ),
      sdp: () =>
        withTimeout(
          fetchBriefingSdp({
            session: this.deps.sdp(),
            enabled: settings.features.sdpRead,
            logger: this.log,
            now: this.now,
          }),
          { ...unavailable, requests: [] },
        ),
      calendar: () =>
        withTimeout(fetchBriefingAgenda({ ...m365, enabled: settings.features.outlookRead }), {
          ...unavailable,
          events: [],
        }),
      mail: () =>
        withTimeout(fetchBriefingMail({ ...m365, enabled: settings.features.outlookRead }), {
          ...unavailable,
          items: [],
        }),
      teams: () =>
        withTimeout(fetchBriefingTeams({ ...m365, enabled: settings.features.teamsRead }), {
          ...unavailable,
          items: [],
        }),
    }
    return fetchers[key]()
  }

  /** Mọi nguồn chạy song song và độc lập; không nguồn nào ném (spec briefing-work-sources). */
  private async loadSources(settings: AppSettings): Promise<SourceResults> {
    const localDate = this.localDate()
    const nowMs = this.now().getTime()
    const sameDay = this.source !== null && this.source.localDate === localDate
    const cached = sameDay && this.source !== null ? this.source.results : {}
    const cachedAt = sameDay && this.source !== null ? this.source.cachedAt : {}
    const fresh = (key: SourceKey): boolean =>
      !SHORT_LIVED_SOURCES.has(key) || nowMs - (cachedAt[key] ?? 0) < ATTENTION_CACHE_TTL_MS
    const load = <K extends SourceKey>(key: K): Promise<SourceResults[K]> => {
      const hit = fresh(key) ? cached[key] : undefined
      return hit !== undefined
        ? Promise.resolve(hit as SourceResults[K])
        : this.fetchSource(key, settings)
    }
    const [redmine, sdp, calendar, mail, teams] = await Promise.all([
      load('redmine'),
      load('sdp'),
      load('calendar'),
      load('mail'),
      load('teams'),
    ])
    const results: SourceResults = { redmine, sdp, calendar, mail, teams }
    const keep: Partial<Record<SourceKey, SourceResults[SourceKey]>> = {}
    const keepAt: Partial<Record<SourceKey, number>> = {}
    for (const key of Object.keys(results) as SourceKey[]) {
      if (TRANSIENT_SOURCE_STATUSES.has(results[key].status)) continue
      keep[key] = results[key]
      keepAt[key] = cached[key] === results[key] ? (cachedAt[key] ?? nowMs) : nowMs
    }
    this.source = { localDate, results: keep as Partial<SourceResults>, cachedAt: keepAt }
    return results
  }

  private async loadSummary(
    briefing: Briefing,
    settings: AppSettings,
  ): Promise<DailyBriefingView['summary']> {
    const input = buildSummaryPrompt(briefing)
    const cached = this.summary
    if (settings.dailyBriefingSummaryEnabled && cached !== null && cached.input === input) {
      return cached.summary
    }

    const summary = await summarizeBriefing(briefing, {
      ...this.deps.summary,
      enabled: () => settings.dailyBriefingSummaryEnabled,
      logger: this.log,
    })
    // Chỉ giữ đoạn dẫn thành công: hỏng tạm thời thì lần sau thử lại.
    if (summary.status === 'ok') this.summary = { input, summary }
    return summary
  }

  private toView(
    briefing: Briefing,
    sources: readonly BriefingSourceStateView[],
    summary: DailyBriefingView['summary'],
    cases: ReadonlyMap<string, BriefingCaseView>,
    extra: Pick<DailyBriefingView, 'agenda' | 'attention'>,
  ): DailyBriefingView {
    const baseUrl = this.deps.redmineBaseUrl()
    const sdp = this.deps.sdp()
    const groups: BriefingGroupView[] = briefing.groups.map((group) => ({
      group: group.group,
      truncatedCount: group.truncatedCount,
      items: group.items.map((item): BriefingItemView => ({
        id: item.id,
        source: item.source,
        commitmentId: item.source === 'commitment' ? item.id.slice('commitment:'.length) : null,
        case: cases.get(item.id) ?? null,
        title: item.title,
        detail: item.detail,
        reference: item.reference,
        url:
          item.reference === null
            ? null
            : item.source === 'sdp'
              ? sdpUrl(sdp, item.reference)
              : issueUrl(baseUrl, item.reference),
        sourceConversationId: item.sourceConversationId,
        status: item.status,
        group: item.group,
        reason: item.reason,
        at: item.at,
        dueAt: item.dueAt,
        updatedAt: item.updatedAt,
      })),
    }))

    return {
      enabled: true,
      generatedAt: briefing.generatedAt,
      localDate: briefing.localDate,
      groups,
      totalItems: briefing.totalItems,
      truncatedTotal: briefing.truncatedTotal,
      sources,
      summary,
      ...extra,
    }
  }

  private disabledView(): DailyBriefingView {
    const now = this.now()
    return {
      enabled: false,
      generatedAt: now.toISOString(),
      localDate: this.localDate(),
      groups: [],
      totalItems: 0,
      truncatedTotal: 0,
      sources: [],
      summary: { status: 'disabled', text: null },
      agenda: [],
      attention: [],
    }
  }

  private async build(): Promise<DailyBriefingView> {
    const settings = this.deps.settings()
    if (!settings.dailyBriefingEnabled) return this.disabledView()

    const started = Date.now()
    const now = this.now()

    // Redmine hỏng không chặn phần cục bộ: `fetchBriefingIssues` không ném, mọi lỗi thành
    // trạng thái nguồn. Cam kết đọc SAU khi chờ để bản tin luôn phản ánh DB lúc trả về.
    const { redmine, sdp, calendar, mail, teams } = await this.loadSources(settings)
    const commitments = this.loadCommitments()
    const cases = this.loadCaseContext(commitments, settings.features.baWorkbench)

    const briefing = buildBriefing({
      now,
      timeZoneOffsetMinutes: this.offsetMinutes(),
      commitments: this.toBriefingInput(commitments),
      issues: redmine.issues,
      sdpRequests: sdp.requests,
    })

    const sources: BriefingSourceStateView[] = [
      {
        source: 'commitment',
        status: commitments.length === 0 ? 'empty' : 'ok',
        fetchedAt: now.toISOString(),
        itemCount: commitments.length,
        truncatedCount: 0,
      },
      {
        source: 'redmine',
        status: redmine.status,
        fetchedAt: redmine.fetchedAt,
        itemCount: redmine.issues.length,
        truncatedCount: redmine.truncatedCount,
      },
      {
        source: 'sdp',
        status: sdp.status,
        fetchedAt: sdp.fetchedAt,
        itemCount: sdp.requests.length,
        truncatedCount: sdp.truncatedCount,
      },
      {
        source: 'calendar',
        status: calendar.status,
        fetchedAt: calendar.fetchedAt,
        itemCount: calendar.events.length,
        truncatedCount: calendar.truncatedCount,
      },
      {
        source: 'mail',
        status: mail.status,
        fetchedAt: mail.fetchedAt,
        itemCount: mail.items.length,
        truncatedCount: mail.truncatedCount,
      },
      {
        source: 'teams',
        status: teams.status,
        fetchedAt: teams.fetchedAt,
        itemCount: teams.items.length,
        truncatedCount: teams.truncatedCount,
      },
    ]

    const summary = await this.loadSummary(briefing, settings)
    const view = this.toView(briefing, sources, summary, cases, {
      agenda: calendar.events,
      attention: [...mail.items, ...teams.items],
    })

    // Chỉ số đếm và enum. Tiêu đề cam kết và tiêu đề issue không bao giờ vào log.
    this.log.info('briefing-built', {
      commitmentCount: commitments.length,
      redmineStatus: redmine.status,
      redmineCount: redmine.issues.length,
      sdpStatus: sdp.status,
      sdpCount: sdp.requests.length,
      calendarStatus: calendar.status,
      mailStatus: mail.status,
      teamsStatus: teams.status,
      totalItems: view.totalItems,
      summaryStatus: summary.status,
      durationMs: Date.now() - started,
    })

    return view
  }
}
