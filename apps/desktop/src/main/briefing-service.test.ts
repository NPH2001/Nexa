import { describe, expect, it, vi, type Mock } from 'vitest'
import type { SdpSession } from '@nexa/servicedesk-plus'
import type { M365Session } from '@nexa/microsoft-graph'
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type Commitment,
  type McpToolSource,
} from '@nexa/shared-types'
import { Logger, MemorySink } from '@nexa/observability'
import type { CommitmentRepository } from '@nexa/local-store'
import type { ChatRequest, ChatResult, RequestContext } from '@nexa/llm-client'
import {
  DailyBriefingService,
  type DailyBriefingDeps,
  ATTENTION_CACHE_TTL_MS,
} from './briefing-service.js'
import type { BriefingSummaryLlm } from './briefing-summary.js'

type CompleteMock = Mock<(request: ChatRequest, ctx: RequestContext) => Promise<ChatResult>>

const PROFILE = 'profile-1'
const NOW = new Date('2026-09-01T03:00:00.000Z') // 10:00 giờ Việt Nam

function commitment(over: Partial<Commitment> = {}): Commitment {
  return {
    id: 'c1',
    profileId: PROFILE,
    title: 'Chốt hợp đồng ABBANK',
    nextAction: 'Gửi bản cuối',
    status: 'active',
    dueAt: '2026-08-31T03:00:00.000Z',
    checkInAt: null,
    completedAt: null,
    sourceConversationId: null,
    caseId: null,
    dataScope: 'standard',
    createdBy: 'user',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-30T00:00:00.000Z',
    ...over,
  }
}

function redminePayload(issues: unknown[]): string {
  return JSON.stringify({ total_count: issues.length, issues })
}

interface Harness {
  readonly service: DailyBriefingService
  readonly sink: MemorySink
  readonly listSpy: ReturnType<typeof vi.fn>
  readonly callTool: ReturnType<typeof vi.fn>
  readonly complete: CompleteMock
  readonly redmineFactory: ReturnType<typeof vi.fn>
}

function harness(
  over: {
    readonly commitments?: readonly Commitment[]
    readonly settings?: Partial<AppSettings>
    readonly redmine?: Pick<McpToolSource, 'callTool'> | null
    readonly callTool?: ReturnType<typeof vi.fn>
    readonly complete?: CompleteMock
    readonly now?: () => Date
    readonly caseTitles?: () => ReadonlyMap<string, string>
    readonly sdp?: SdpSession | null
    readonly m365?: M365Session | null
  } = {},
): Harness {
  const sink = new MemorySink()
  const listSpy = vi.fn().mockReturnValue([...(over.commitments ?? [])])
  const callTool = over.callTool ?? vi.fn().mockResolvedValue({ rawText: redminePayload([]) })
  const complete: CompleteMock =
    over.complete ??
    (vi.fn().mockResolvedValue({
      text: 'Hôm nay có việc quá hạn.',
      toolCalls: [],
      finishReason: 'stop',
    }) as CompleteMock)

  const redmineFactory = vi.fn(() =>
    over.redmine === null ? null : ({ callTool } as unknown as Pick<McpToolSource, 'callTool'>),
  )

  const deps: DailyBriefingDeps = {
    profileId: PROFILE,
    commitments: { list: listSpy } as unknown as CommitmentRepository,
    caseTitles: over.caseTitles ?? (() => new Map()),
    settings: () => ({ ...DEFAULT_APP_SETTINGS, ...over.settings }),
    redmine: redmineFactory as unknown as DailyBriefingDeps['redmine'],
    redmineBaseUrl: () => 'https://redmine.corp.local/',
    sdp: () => over.sdp ?? null,
    m365: () => over.m365 ?? null,
    summary: {
      resolveModel: () => ({ modelId: 'gpt-4o-mini', provider: 'litellm' }),
      buildLlmClient: (): BriefingSummaryLlm => ({ complete }),
      timeoutMs: () => 30_000,
    },
    logger: new Logger({ sink, minLevel: 'debug' }),
    now: over.now ?? (() => NOW),
    timeZoneOffsetMinutes: () => 420,
  }

  return {
    service: new DailyBriefingService(deps),
    sink,
    listSpy,
    callTool,
    complete,
    redmineFactory,
  }
}

describe('DailyBriefingService — ghép hai nguồn', () => {
  it('ghép cam kết và issue vào cùng bản tin', async () => {
    const { service } = harness({
      commitments: [commitment()],
      callTool: vi.fn().mockResolvedValue({
        rawText: redminePayload([{ id: 1, subject: 'Sửa lỗi đăng nhập', due_date: '2026-09-01' }]),
      }),
    })

    const view = await service.get()

    expect(view.enabled).toBe(true)
    expect(view.localDate).toBe('2026-09-01')
    expect(view.totalItems).toBe(2)
    expect(view.groups.find((g) => g.group === 'overdue')?.items[0]?.id).toBe('commitment:c1')
    expect(view.groups.find((g) => g.group === 'due_today')?.items[0]?.id).toBe('redmine:#1')
  })

  it('dựng link issue từ base URL đã cấu hình', async () => {
    const { service } = harness({
      callTool: vi.fn().mockResolvedValue({ rawText: redminePayload([{ id: 9, subject: 'A' }]) }),
    })
    const view = await service.get()
    const item = view.groups.flatMap((g) => g.items).find((i) => i.id === 'redmine:#9')
    expect(item?.url).toBe('https://redmine.corp.local/issues/9')
  })

  it('chỉ lấy cam kết đang chạy, bỏ cam kết đã tạm gác', async () => {
    const { service } = harness({
      commitments: [
        commitment({ id: 'active-1', status: 'active' }),
        commitment({ id: 'blocked-1', status: 'blocked' }),
        commitment({ id: 'paused-1', status: 'paused' }),
      ],
    })
    const ids = (await service.get()).groups.flatMap((g) => g.items).map((i) => i.id)
    expect(ids).toContain('commitment:active-1')
    expect(ids).toContain('commitment:blocked-1')
    expect(ids).not.toContain('commitment:paused-1')
  })

  it('bind vào profile hiện tại', async () => {
    const { service, listSpy } = harness({ commitments: [commitment()] })
    await service.get()
    expect(listSpy).toHaveBeenCalledWith(PROFILE, { includeCompleted: false })
  })
})

describe('DailyBriefingService — hỏng một nguồn', () => {
  it('vẫn trả phần cam kết khi Redmine lỗi', async () => {
    const { service } = harness({
      commitments: [commitment()],
      callTool: vi.fn().mockRejectedValue(new Error('gateway down')),
    })

    const view = await service.get()

    expect(view.totalItems).toBe(1)
    expect(view.sources.find((s) => s.source === 'redmine')?.status).toBe('error')
    expect(view.sources.find((s) => s.source === 'commitment')?.status).toBe('ok')
  })

  it('phân biệt "chưa kết nối Redmine" với "không có việc nào"', async () => {
    const { service } = harness({ redmine: null, commitments: [commitment()] })
    const view = await service.get()
    const redmine = view.sources.find((s) => s.source === 'redmine')
    expect(redmine?.status).toBe('not_configured')
    expect(redmine?.itemCount).toBe(0)
  })

  it('cờ redmineRead tắt thành trạng thái chính sách, không phải lỗi', async () => {
    const { service, callTool } = harness({
      settings: { features: { ...DEFAULT_APP_SETTINGS.features, redmineRead: false } },
    })
    const view = await service.get()
    expect(view.sources.find((s) => s.source === 'redmine')?.status).toBe('disabled_by_policy')
    expect(callTool).not.toHaveBeenCalled()
  })

  it('báo phần Redmine còn sót lại thay vì im lặng cắt', async () => {
    const { service } = harness({
      callTool: vi.fn().mockResolvedValue({
        rawText: JSON.stringify({ total_count: 90, issues: [{ id: 1, subject: 'A' }] }),
      }),
    })
    const view = await service.get()
    expect(view.sources.find((s) => s.source === 'redmine')?.truncatedCount).toBe(89)
  })
})

describe('DailyBriefingService — cache', () => {
  it('mở lại trong cùng ngày dùng cache, không gọi lại Redmine', async () => {
    const { service, callTool } = harness()
    await service.get()
    await service.get()
    expect(callTool).toHaveBeenCalledTimes(1)
  })

  it('làm mới tường minh thì gọi lại nguồn', async () => {
    const { service, callTool } = harness()
    await service.get()
    await service.refresh()
    expect(callTool).toHaveBeenCalledTimes(2)
  })

  it('không cache một lần Redmine hỏng tạm thời — mở lại Today là thử lại', async () => {
    const callTool = vi.fn().mockRejectedValue(new Error('gateway down'))
    const { service } = harness({ callTool })
    await service.get()
    await service.get()
    expect(callTool).toHaveBeenCalledTimes(2)
  })

  it('vẫn cache nguồn Redmine khi chỉ là chưa cấu hình; cam kết luôn đọc lại từ DB', async () => {
    const { service, listSpy, redmineFactory } = harness({ redmine: null })
    await service.get()
    await service.get()
    expect(redmineFactory).toHaveBeenCalledTimes(1)
    expect(listSpy).toHaveBeenCalledTimes(2)
  })

  it('sang ngày địa phương mới thì dựng lại', async () => {
    let clock = NOW
    const { service, callTool } = harness({ now: () => clock })
    await service.get()
    clock = new Date('2026-09-02T03:00:00.000Z')
    const view = await service.get()
    expect(callTool).toHaveBeenCalledTimes(2)
    expect(view.localDate).toBe('2026-09-02')
  })
})

describe('DailyBriefingService — cờ tắt', () => {
  it('trả bản tin rỗng đã tắt và không chạm nguồn nào', async () => {
    const { service, callTool, listSpy } = harness({ settings: { dailyBriefingEnabled: false } })
    const view = await service.get()
    expect(view.enabled).toBe(false)
    expect(view.groups).toEqual([])
    expect(callTool).not.toHaveBeenCalled()
    expect(listSpy).not.toHaveBeenCalled()
  })
})

describe('DailyBriefingService — chỉ đọc và kín tiếng', () => {
  it('không gọi tool nào ngoài redmine_search_issues', async () => {
    const { service, callTool } = harness({ commitments: [commitment()] })
    await service.get()
    for (const [name] of callTool.mock.calls) expect(name).toBe('redmine_search_issues')
  })

  it('không ghi nội dung cam kết hay tiêu đề issue vào log', async () => {
    const { service, sink } = harness({
      commitments: [commitment({ title: 'Chốt hợp đồng ABBANK', nextAction: 'Gửi pháp chế' })],
      callTool: vi.fn().mockResolvedValue({
        rawText: redminePayload([{ id: 1, subject: 'Bí mật thương vụ' }]),
      }),
    })
    await service.get()
    const text = sink.asText()
    expect(text).not.toContain('ABBANK')
    expect(text).not.toContain('Gửi pháp chế')
    expect(text).not.toContain('Bí mật thương vụ')
    expect(text).toContain('briefing-built')
  })
})

describe('DailyBriefingService — cam kết gắn hồ sơ (connect-today-commitments-and-cases)', () => {
  const linked = (over: Partial<Commitment> = {}): Commitment =>
    commitment({ caseId: 'case-1', dataScope: 'internal_only', ...over })

  it('mục cam kết mang commitmentId và hồ sơ liên kết, chỉ một lần mỗi cam kết', async () => {
    const { service } = harness({
      commitments: [linked(), commitment({ id: 'c2', dueAt: null })],
      settings: { features: { ...DEFAULT_APP_SETTINGS.features, baWorkbench: true } },
      caseTitles: () => new Map([['case-1', 'KYC khách A']]),
    })

    const view = await service.get()
    const items = view.groups.flatMap((group) => group.items)

    expect(items.filter((item) => item.commitmentId === 'c1')).toHaveLength(1)
    expect(view.totalItems).toBe(2)
    expect(items.find((item) => item.commitmentId === 'c1')?.case).toEqual({
      id: 'case-1',
      title: 'KYC khách A',
      status: 'ok',
    })
    expect(items.find((item) => item.commitmentId === 'c2')?.case).toBeNull()
  })

  it('cam kết gắn hồ sơ không có mốc nằm in_progress, không bị gán hạn', async () => {
    const { service } = harness({
      commitments: [linked({ dueAt: null, checkInAt: null })],
      settings: { features: { ...DEFAULT_APP_SETTINGS.features, baWorkbench: true } },
      caseTitles: () => new Map([['case-1', 'Hạn 01/09 trong tên hồ sơ']]),
    })

    const view = await service.get()
    const item = view.groups.find((group) => group.group === 'in_progress')?.items[0]
    expect(item).toMatchObject({ commitmentId: 'c1', dueAt: null, at: null })
  })

  it('cờ BA tắt thì bỏ metadata hồ sơ và không đọc hồ sơ', async () => {
    const caseTitles = vi.fn(() => new Map([['case-1', 'KYC khách A']]))
    const { service } = harness({ commitments: [linked()], caseTitles })

    const view = await service.get()

    expect(view.groups.flatMap((group) => group.items)[0]?.case).toBeNull()
    expect(caseTitles).not.toHaveBeenCalled()
  })

  it('metadata hồ sơ lỗi vẫn giữ cam kết, đánh dấu unavailable và không log tên hồ sơ', async () => {
    const { service, sink } = harness({
      commitments: [linked()],
      settings: { features: { ...DEFAULT_APP_SETTINGS.features, baWorkbench: true } },
      caseTitles: () => {
        throw new Error('decrypt failed: KYC khách A')
      },
    })

    const view = await service.get()
    const item = view.groups.flatMap((group) => group.items)[0]

    expect(item?.title).toBe('Chốt hợp đồng ABBANK')
    expect(item?.case).toEqual({ id: 'case-1', title: null, status: 'unavailable' })
    expect(sink.asText()).toContain('briefing-case-context-unavailable')
    expect(sink.asText()).not.toContain('KYC khách A')
  })

  it('mutation cục bộ hiện ngay ở lần get sau mà không gọi lại Redmine', async () => {
    const { service, listSpy, callTool } = harness({ commitments: [commitment()] })
    await service.get()

    listSpy.mockReturnValue([])
    const afterComplete = await service.get()
    expect(afterComplete.groups.flatMap((group) => group.items)).toEqual([])

    listSpy.mockReturnValue([commitment()])
    const afterReopen = await service.get()
    expect(afterReopen.groups.flatMap((group) => group.items)[0]?.commitmentId).toBe('c1')

    expect(callTool).toHaveBeenCalledTimes(1)
  })

  it('lần dựng bắt đầu trước mutation đọc cam kết sau khi chờ Redmine', async () => {
    let release: (value: { rawText: string }) => void = () => undefined
    const callTool = vi.fn(() => new Promise<{ rawText: string }>((resolve) => (release = resolve)))
    const { service, listSpy } = harness({ commitments: [commitment()], callTool })

    const pending = service.get()
    listSpy.mockReturnValue([])
    release({ rawText: redminePayload([]) })

    expect((await pending).groups.flatMap((group) => group.items)).toEqual([])
  })

  it('đoạn dẫn được dùng lại khi đầu vào không đổi và bị bỏ khi đầu vào đổi', async () => {
    const { service, listSpy, complete } = harness({
      commitments: [commitment()],
      settings: { dailyBriefingSummaryEnabled: true },
    })

    await service.get()
    await service.get()
    expect(complete).toHaveBeenCalledTimes(1)

    listSpy.mockReturnValue([commitment({ title: 'Việc khác' })])
    await service.get()
    expect(complete).toHaveBeenCalledTimes(2)
  })

  it('Redmine lỗi không che cam kết gắn hồ sơ', async () => {
    const { service } = harness({
      commitments: [linked()],
      settings: { features: { ...DEFAULT_APP_SETTINGS.features, baWorkbench: true } },
      caseTitles: () => new Map([['case-1', 'KYC khách A']]),
      callTool: vi.fn().mockRejectedValue(new Error('gateway down')),
    })

    const view = await service.get()

    expect(view.sources.find((source) => source.source === 'redmine')?.status).not.toBe('ok')
    expect(view.groups.flatMap((group) => group.items)[0]?.case?.status).toBe('ok')
  })
})

// ── Nguồn mới: SDP, lịch, mail, Teams (openspec connect-microsoft-365-and-sdp) ──

function fakeSdp(get: ReturnType<typeof vi.fn>): SdpSession {
  return {
    technician: { id: '7', name: 'Nguyễn A' },
    unavailableCode: undefined,
    client: { baseUrl: 'https://sdp.corp.local', get },
  } as unknown as SdpSession
}

function fakeM365(get: ReturnType<typeof vi.fn>, state = 'connected'): M365Session {
  return { auth: { status: { state } }, graph: { get } } as unknown as M365Session
}

const sdpRequests = (n: number) => ({
  requests: Array.from({ length: n }, (_, i) => ({
    id: String(100 + i),
    subject: `Máy in tầng ${String(i)}`,
    status: { name: 'Open' },
    due_by_time: { value: String(Date.parse('2026-08-30T03:00:00.000Z')) },
  })),
  list_info: { has_more_rows: false, total_count: n },
})

function graphRouter(routes: Record<string, unknown>) {
  return vi.fn((path: string) => {
    if (!(path in routes)) return Promise.reject(new Error(`unexpected ${path}`))
    const value = routes[path]
    return value instanceof Promise ? value : Promise.resolve(value)
  })
}

describe('DailyBriefingService — nguồn công việc mới', () => {
  it('ticket SDP quá hạn nằm trong nhóm Quá hạn cùng cam kết, có link WorkOrder', async () => {
    const { service } = harness({
      commitments: [commitment()],
      sdp: fakeSdp(vi.fn().mockResolvedValue(sdpRequests(1))),
    })
    const view = await service.get()
    const overdue = view.groups.find((g) => g.group === 'overdue')
    expect(overdue?.items.map((i) => i.source).sort()).toEqual(['commitment', 'sdp'])
    const ticket = overdue?.items.find((i) => i.source === 'sdp')
    expect(ticket).toMatchObject({ reference: '#100', title: 'Máy in tầng 0' })
    expect(ticket?.url).toBe('https://sdp.corp.local/WorkOrder.do?woMode=viewWO&woID=100')
    expect(view.sources.find((s) => s.source === 'sdp')?.status).toBe('ok')
  })

  it('chưa kết nối Microsoft 365 ⇒ lịch/mail/Teams là not_configured, không phải "không có gì"', async () => {
    const view = await harness().service.get()
    for (const source of ['calendar', 'mail', 'teams'] as const) {
      expect(view.sources.find((s) => s.source === source)?.status).toBe('not_configured')
    }
    expect(view.agenda).toEqual([])
  })

  it('Graph treo không chặn SDP và cam kết; lịch/mail/Teams thành unavailable', async () => {
    vi.useFakeTimers({ now: NOW })
    try {
      const never = new Promise(() => undefined)
      const { service } = harness({
        commitments: [commitment()],
        sdp: fakeSdp(vi.fn().mockResolvedValue(sdpRequests(2))),
        m365: fakeM365(vi.fn(() => never)),
      })
      const pending = service.get()
      await vi.advanceTimersByTimeAsync(20_000)
      const view = await pending
      expect(view.totalItems).toBe(3)
      for (const source of ['calendar', 'mail', 'teams'] as const) {
        expect(view.sources.find((s) => s.source === source)?.status).toBe('unavailable')
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('lịch họp hôm nay: bỏ sự kiện đã huỷ, sắp theo giờ bắt đầu', async () => {
    const get = graphRouter({
      'me/calendarView': {
        value: [
          {
            id: 'b',
            subject: 'Họp chiều',
            start: { dateTime: '2026-09-01T14:00:00' },
            end: { dateTime: '2026-09-01T15:00:00' },
            isOnlineMeeting: true,
          },
          {
            id: 'x',
            subject: 'Đã huỷ',
            start: { dateTime: '2026-09-01T08:00:00' },
            isCancelled: true,
          },
          {
            id: 'a',
            subject: 'Standup',
            start: { dateTime: '2026-09-01T09:00:00' },
            end: { dateTime: '2026-09-01T09:15:00' },
          },
        ],
      },
      'me/mailFolders/inbox/messages': { value: [] },
      me: { id: 'me-id' },
      'me/chats': { value: [] },
    })
    const view = await harness({ m365: fakeM365(get) }).service.get()
    expect(view.agenda.map((e) => [e.subject, e.online])).toEqual([
      ['Standup', false],
      ['Họp chiều', true],
    ])
    expect(view.sources.find((s) => s.source === 'calendar')?.status).toBe('ok')
    expect(view.sources.find((s) => s.source === 'mail')?.status).toBe('empty')
  })

  it('hơn 20 mail cần chú ý: hiện 20 và đếm phần còn lại; mục không mang nội dung', async () => {
    const mails = Array.from({ length: 27 }, (_, i) => ({
      id: `m${String(i)}`,
      subject: `Duyệt hồ sơ ${String(i)}`,
      importance: 'high',
      bodyPreview: 'NỘI DUNG BÍ MẬT',
      from: { emailAddress: { name: 'Sếp', address: 'sep@corp.vn' } },
      receivedDateTime: '2026-09-01T01:00:00Z',
      webLink: 'https://outlook.office.com/mail/x',
    }))
    const get = graphRouter({
      'me/calendarView': { value: [] },
      'me/mailFolders/inbox/messages': {
        value: [...mails, { id: 'low', subject: 'Bản tin', importance: 'normal' }],
      },
      me: { id: 'me-id' },
      'me/chats': { value: [] },
    })
    const view = await harness({ m365: fakeM365(get) }).service.get()
    const mail = view.attention.filter((a) => a.source === 'mail')
    expect(mail).toHaveLength(20)
    expect(view.sources.find((s) => s.source === 'mail')?.truncatedCount).toBe(7)
    expect(JSON.stringify(view.attention)).not.toContain('NỘI DUNG BÍ MẬT')
    expect(mail[0]).toMatchObject({ from: 'Sếp', url: 'https://outlook.office.com/mail/x' })
  })

  it('Teams: chỉ chat có tin chưa đọc mà tin cuối không phải của tôi', async () => {
    const chat = (id: string, fromId: string, lastAt: string, readAt: string) => ({
      id,
      chatType: 'oneOnOne',
      webUrl: 'https://teams.microsoft.com/l/chat/' + id,
      members: [
        { userId: 'me-id', displayName: 'Tôi' },
        { userId: 'u2', displayName: 'Bình' },
      ],
      viewpoint: { lastMessageReadDateTime: readAt },
      lastMessagePreview: {
        createdDateTime: lastAt,
        from: { user: { id: fromId, displayName: 'Bình' } },
        body: { content: 'nội dung riêng' },
      },
    })
    const get = graphRouter({
      'me/calendarView': { value: [] },
      'me/mailFolders/inbox/messages': { value: [] },
      me: { id: 'me-id' },
      'me/chats': {
        value: [
          chat('19:unread', 'u2', '2026-09-01T02:00:00Z', '2026-09-01T01:00:00Z'),
          chat('19:read', 'u2', '2026-09-01T02:00:00Z', '2026-09-01T02:30:00Z'),
          chat('19:mine', 'me-id', '2026-09-01T02:00:00Z', '2026-09-01T01:00:00Z'),
        ],
      },
    })
    const view = await harness({ m365: fakeM365(get) }).service.get()
    const teams = view.attention.filter((a) => a.source === 'teams')
    expect(teams.map((t) => t.id)).toEqual(['teams:19:unread'])
    expect(teams[0]).toMatchObject({ title: 'Bình', from: 'Bình' })
    expect(JSON.stringify(teams)).not.toContain('nội dung riêng')
  })

  it('lỗi xác thực Graph ⇒ unauthenticated; SDP PAT sai ⇒ unauthenticated', async () => {
    const { NexaError, ERROR_CODES } = await import('@nexa/shared-types')
    const get = vi.fn().mockRejectedValue(new NexaError(ERROR_CODES.M365_AUTH_REQUIRED))
    const sdp = {
      technician: undefined,
      unavailableCode: ERROR_CODES.SDP_AUTH_FAILED,
    } as unknown as SdpSession
    const view = await harness({ m365: fakeM365(get), sdp }).service.get()
    expect(view.sources.find((s) => s.source === 'calendar')?.status).toBe('unauthenticated')
    expect(view.sources.find((s) => s.source === 'sdp')?.status).toBe('unauthenticated')
  })
})

describe('DailyBriefingService — mail/Teams làm mới sau 15 phút', () => {
  it('trong 15 phút dùng cache; quá 15 phút thì gọi lại mail/Teams nhưng không gọi lại lịch', async () => {
    let clock = NOW
    const get = graphRouter({
      'me/calendarView': { value: [] },
      'me/mailFolders/inbox/messages': { value: [] },
      me: { id: 'me-id' },
      'me/chats': { value: [] },
    })
    const { service } = harness({ m365: fakeM365(get), now: () => clock })
    const calls = (path: string): number => get.mock.calls.filter(([p]) => p === path).length

    await service.get()
    clock = new Date(NOW.getTime() + ATTENTION_CACHE_TTL_MS - 1)
    await service.get()
    expect(calls('me/mailFolders/inbox/messages')).toBe(1)
    expect(calls('me/chats')).toBe(1)

    clock = new Date(NOW.getTime() + ATTENTION_CACHE_TTL_MS)
    await service.get()
    expect(calls('me/mailFolders/inbox/messages')).toBe(2)
    expect(calls('me/chats')).toBe(2)
    expect(calls('me/calendarView')).toBe(1)
  })
})
