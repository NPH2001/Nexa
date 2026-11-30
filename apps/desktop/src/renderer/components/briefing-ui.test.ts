import { describe, expect, it } from 'vitest'
import type {
  BriefingItemView,
  BriefingReasonView,
  BriefingSourceStateView,
  BriefingSourceStatusName,
  DailyBriefingView,
} from '@nexa/shared-types/renderer'
import {
  BRIEFING_GROUP_LABELS,
  attentionTruncatedNote,
  briefingScopeNote,
  briefingSourceNotices,
  formatAgendaTime,
  briefingItemReference,
  briefingSystemHeadline,
  briefingSystemStatus,
  briefingSystems,
  briefingTruncationNotes,
  type BriefingSystemView,
  describeBriefingReason,
  describeBriefingSource,
  formatBriefingDueDate,
  formatBriefingTimestamp,
  isBriefingSourceBroken,
  partitionBriefingNotices,
  unconfiguredSummary,
} from './briefing-ui.js'

function reason(over: Partial<BriefingReasonView> = {}): BriefingReasonView {
  return { kind: 'overdue', at: '2026-08-30T03:00:00.000Z', days: -2, ...over }
}

function source(status: BriefingSourceStatusName): BriefingSourceStateView {
  return { source: 'redmine', status, fetchedAt: null, itemCount: 0, truncatedCount: 0 }
}

describe('describeBriefingReason', () => {
  it('nói bằng ngày chứ không bằng điểm ưu tiên', () => {
    expect(describeBriefingReason(reason({ days: -3 }))).toBe('Quá hạn 3 ngày')
    expect(describeBriefingReason(reason({ kind: 'due_today', days: 0 }))).toBe('Đến hạn hôm nay')
    expect(describeBriefingReason(reason({ kind: 'due_this_week', days: 1 }))).toBe(
      'Đến hạn ngày mai',
    )
    expect(describeBriefingReason(reason({ kind: 'due_this_week', days: 5 }))).toBe('Còn 5 ngày')
  })

  it('không bịa hạn cho việc chưa đặt hạn', () => {
    expect(describeBriefingReason(reason({ kind: 'in_progress', at: null, days: null }))).toBe(
      'Chưa đặt hạn',
    )
  })

  it('gọi đúng tên lịch check-in', () => {
    expect(describeBriefingReason(reason({ kind: 'check_in_due', days: -1 }))).toBe(
      'Đã tới lúc check-in từ 1 ngày trước',
    )
    expect(describeBriefingReason(reason({ kind: 'check_in_due', days: 0 }))).toBe(
      'Đến lúc check-in hôm nay',
    )
  })
})

describe('describeBriefingSource', () => {
  it('nguồn chạy bình thường thì không có thông báo nào', () => {
    expect(describeBriefingSource(source('ok'))).toBeNull()
  })

  it('rỗng thật không phải là hỏng', () => {
    expect(isBriefingSourceBroken(source('empty'))).toBe(false)
    expect(describeBriefingSource(source('empty'))).toBeNull()
  })

  it.each<[BriefingSourceStatusName, boolean]>([
    ['not_configured', false],
    ['disabled_by_policy', false],
    ['unauthenticated', false],
    ['unavailable', true],
    ['error', true],
  ])('trạng thái %s luôn nói ra lý do', (status, canRetry) => {
    const notice = describeBriefingSource(source(status))
    expect(notice).not.toBeNull()
    expect(notice?.message.length).toBeGreaterThan(0)
    expect(notice?.canRetry).toBe(canRetry)
    expect(isBriefingSourceBroken(source(status))).toBe(true)
  })

  it('không bao giờ nói "không có việc nào" cho một nguồn hỏng', () => {
    for (const status of ['unavailable', 'error', 'unauthenticated'] as const) {
      expect(describeBriefingSource(source(status))?.message).not.toMatch(/không có việc/i)
    }
  })
})

describe('nhãn nhóm', () => {
  it('đủ bốn nhóm và không nhóm nào nói bản tin đã đầy đủ', () => {
    expect(Object.keys(BRIEFING_GROUP_LABELS)).toEqual([
      'overdue',
      'due_today',
      'due_this_week',
      'in_progress',
    ])
  })
})

const item = (over: Partial<BriefingItemView> = {}): BriefingItemView => ({
  id: 'redmine:#1',
  source: 'redmine',
  commitmentId: null,
  case: null,
  title: 'A',
  detail: null,
  reference: '#1',
  url: null,
  sourceConversationId: null,
  status: 'In Progress',
  group: 'in_progress',
  reason: reason({ kind: 'in_progress', at: null, days: null }),
  at: null,
  dueAt: null,
  updatedAt: '2026-08-30T00:00:00.000Z',
  ...over,
})

describe('briefingItemReference', () => {
  it('hiện mã ở hệ thống gốc, cam kết thì không có mã', () => {
    expect(briefingItemReference(item({}))).toBe('#1')
    expect(briefingItemReference(item({ source: 'commitment', reference: 'x' }))).toBeNull()
  })
})

describe('formatBriefingTimestamp', () => {
  it('trả dấu gạch cho mốc không đọc được thay vì "Invalid Date"', () => {
    expect(formatBriefingTimestamp('không phải ngày')).toBe('—')
  })
})

describe('formatBriefingDueDate', () => {
  it('nói ngày hết hạn bằng mốc tuyệt đối, theo định dạng Việt Nam', () => {
    // Redmine trả `due_date` không giờ; main neo vào giữa trưa UTC nên ngày địa phương không lệch.
    expect(formatBriefingDueDate(item({ dueAt: '2026-09-12T12:00:00.000Z' }))).toBe('12/09/2026')
  })

  it('im lặng khi mục chưa đặt hạn thay vì hiện nhãn rỗng', () => {
    expect(formatBriefingDueDate(item({ dueAt: null }))).toBeNull()
  })

  it('không hiện gì khi hạn không đọc được', () => {
    expect(formatBriefingDueDate(item({ dueAt: 'hôm nào đó' }))).toBeNull()
  })

  it('lấy hạn thật chứ không lấy mốc đã quyết định nhóm', () => {
    const withCheckIn = item({
      source: 'commitment',
      at: '2026-09-01T03:00:00.000Z',
      dueAt: '2026-09-20T03:00:00.000Z',
    })
    expect(formatBriefingDueDate(withCheckIn)).toBe('20/09/2026')
  })
})

describe('nguồn mới của bản tin (connect-microsoft-365-and-sdp)', () => {
  const state = (
    s: BriefingSourceStateView['source'],
    status: BriefingSourceStatusName,
    truncatedCount = 0,
  ) => ({
    source: s,
    status,
    fetchedAt: null,
    itemCount: 0,
    truncatedCount,
  })

  it('nhãn "chưa gồm lịch họp" chỉ còn khi nguồn lịch hỏng hoặc chưa cấu hình', () => {
    expect(briefingScopeNote([state('calendar', 'ok')])).not.toContain('Chưa gồm lịch họp')
    expect(briefingScopeNote([state('calendar', 'empty')])).not.toContain('Chưa gồm lịch họp')
    expect(briefingScopeNote([state('calendar', 'not_configured')])).toContain('Chưa gồm lịch họp')
    expect(briefingScopeNote([state('calendar', 'unavailable')])).toContain('Chưa gồm lịch họp')
  })

  it('thông báo nguồn gọi đúng tên hệ thống', () => {
    expect(describeBriefingSource(state('sdp', 'unauthenticated'))?.message).toContain(
      'ServiceDesk Plus',
    )
    expect(describeBriefingSource(state('teams', 'unavailable'))?.message).toContain('Teams')
  })

  it('giờ họp theo giờ máy, sự kiện cả ngày', () => {
    const base = { id: '1', subject: 'S', location: null, online: false }
    expect(
      formatAgendaTime({
        ...base,
        allDay: false,
        start: '2026-09-01T09:00:00.0000000',
        end: '2026-09-01T09:15:00.0000000',
      }),
    ).toBe('09:00–09:15')
    expect(formatAgendaTime({ ...base, allDay: true, start: null, end: null })).toBe('Cả ngày')
  })

  it('nói ra số mục bị cắt', () => {
    expect(attentionTruncatedNote(state('mail', 'ok', 7))).toBe('Còn 7 mail nữa.')
    expect(attentionTruncatedNote(state('teams', 'ok', 0))).toBeNull()
  })

  it('mã của ticket SDP', () => {
    expect(briefingItemReference({ source: 'sdp', reference: '#12' } as BriefingItemView)).toBe(
      '#12',
    )
  })
})

describe('briefingSourceNotices: gộp ba nguồn Microsoft 365', () => {
  const s = (source: BriefingSourceStateView['source'], status: BriefingSourceStatusName) => ({
    source,
    status,
    fetchedAt: null,
    itemCount: 0,
    truncatedCount: 0,
  })

  it('lịch, mail, Teams cùng chưa kết nối ⇒ một dòng Microsoft 365', () => {
    const rows = briefingSourceNotices([
      s('commitment', 'ok'),
      s('redmine', 'not_configured'),
      s('calendar', 'not_configured'),
      s('mail', 'not_configured'),
      s('teams', 'not_configured'),
    ])
    expect(rows.map((r) => r.key)).toEqual(['redmine', 'm365'])
    expect(rows[1]?.notice.message).toContain('Microsoft 365')
  })

  it('lý do khác nhau ⇒ giữ từng dòng để không giấu nguồn hỏng', () => {
    const rows = briefingSourceNotices([
      s('calendar', 'unavailable'),
      s('mail', 'not_configured'),
      s('teams', 'not_configured'),
    ])
    expect(rows.map((r) => r.key)).toEqual(['calendar', 'mail', 'teams'])
  })

  it('chỉ một nguồn hỏng ⇒ không gộp', () => {
    const rows = briefingSourceNotices([
      s('calendar', 'ok'),
      s('mail', 'ok'),
      s('teams', 'unavailable'),
    ])
    expect(rows.map((r) => r.key)).toEqual(['teams'])
  })
})

describe('partitionBriefingNotices + unconfiguredSummary (polish-ui-and-today-focus)', () => {
  const s = (source: BriefingSourceStateView['source'], status: BriefingSourceStatusName) => ({
    source,
    status,
    fetchedAt: null,
    itemCount: 0,
    truncatedCount: 0,
  })

  it('chỉ nguồn chưa kết nối vào nhóm gom; nguồn hỏng giữ nguyên thứ tự ở nhóm lỗi', () => {
    const { problems, unconfigured } = partitionBriefingNotices(
      briefingSourceNotices([
        s('redmine', 'unavailable'),
        s('sdp', 'not_configured'),
        s('calendar', 'unauthenticated'),
        s('mail', 'disabled_by_policy'),
        s('teams', 'not_configured'),
      ]),
    )
    expect(problems.map((r) => r.key)).toEqual(['redmine', 'calendar', 'mail'])
    expect(unconfigured.map((r) => r.key)).toEqual(['sdp', 'teams'])
  })

  it('cam kết không bao giờ bị gom thành "chưa kết nối"', () => {
    const rows = [
      {
        key: 'commitment',
        source: 'commitment' as const,
        status: 'not_configured' as const,
        notice: { tone: 'info' as const, message: 'x', canRetry: false },
      },
    ]
    expect(partitionBriefingNotices(rows).unconfigured).toEqual([])
  })

  it('nêu tên từng nguồn, nối bằng "và", Microsoft 365 đã gộp ra một tên', () => {
    const { unconfigured } = partitionBriefingNotices(
      briefingSourceNotices([
        s('redmine', 'not_configured'),
        s('sdp', 'not_configured'),
        s('calendar', 'not_configured'),
        s('mail', 'not_configured'),
        s('teams', 'not_configured'),
      ]),
    )
    expect(unconfiguredSummary(unconfigured)).toBe(
      'Chưa kết nối Redmine, ServiceDesk Plus và Microsoft 365 nên bản tin chưa có việc từ các nguồn này.',
    )
  })

  it('một nguồn thì nói "nguồn này"; không có nguồn nào thì null', () => {
    const one = partitionBriefingNotices(briefingSourceNotices([s('sdp', 'not_configured')]))
    expect(unconfiguredSummary(one.unconfigured)).toBe(
      'Chưa kết nối ServiceDesk Plus nên bản tin chưa có việc từ nguồn này.',
    )
    expect(unconfiguredSummary([])).toBeNull()
  })
})

describe('briefingSystems: chia bản tin theo hệ thống', () => {
  const st = (
    src: BriefingSourceStateView['source'],
    status: BriefingSourceStatusName,
  ): BriefingSourceStateView => ({
    source: src,
    status,
    fetchedAt: null,
    itemCount: 0,
    truncatedCount: 0,
  })
  const briefing = (over: Partial<DailyBriefingView> = {}): DailyBriefingView => ({
    enabled: true,
    generatedAt: '2026-08-30T00:00:00.000Z',
    localDate: '2026-08-30',
    groups: [
      {
        group: 'overdue',
        items: [
          item({ id: 'c1', source: 'commitment', group: 'overdue' }),
          item({ id: 'r1', group: 'overdue' }),
        ],
        truncatedCount: 0,
      },
      { group: 'due_today', items: [], truncatedCount: 0 },
      { group: 'due_this_week', items: [], truncatedCount: 2 },
      { group: 'in_progress', items: [item({ id: 'r2' })], truncatedCount: 0 },
    ],
    totalItems: 3,
    truncatedTotal: 2,
    sources: [
      st('commitment', 'ok'),
      st('redmine', 'ok'),
      st('sdp', 'not_configured'),
      st('calendar', 'not_configured'),
      st('mail', 'not_configured'),
      st('teams', 'not_configured'),
    ],
    summary: { status: 'disabled', text: null },
    agenda: [],
    attention: [],
    ...over,
  })
  const bySystem = (b: DailyBriefingView) =>
    Object.fromEntries(briefingSystems(b).map((v) => [v.system, v]))

  it('mỗi mục nằm đúng một hệ thống, giữ nhóm và thứ tự', () => {
    const s = bySystem(briefing())
    expect(s['commitment']?.groups.map((g) => g.items.map((i) => i.id))).toEqual([['c1']])
    expect(s['redmine']?.groups.map((g) => [g.group, g.items.map((i) => i.id)])).toEqual([
      ['overdue', ['r1']],
      ['in_progress', ['r2']],
    ])
    expect(s['redmine']).toMatchObject({ itemCount: 2, overdueCount: 1, state: 'ok' })
  })

  it('thứ tự hệ thống cố định: Microsoft 365, cam kết, Redmine, ServiceDesk Plus', () => {
    expect(briefingSystems(briefing()).map((v) => v.system)).toEqual([
      'm365',
      'commitment',
      'redmine',
      'sdp',
    ])
  })

  it('chưa kết nối và hỏng là hai trạng thái khác nhau, không cái nào thành "không có việc"', () => {
    const s = bySystem(
      briefing({ sources: [st('commitment', 'ok'), st('redmine', 'unavailable')] }),
    )
    expect(s['redmine']?.state).toBe('problem')
    expect(briefingSystemStatus(s['redmine'] as BriefingSystemView).text).toBe('Đang thiếu dữ liệu')
    expect(bySystem(briefing())['sdp']?.state).toBe('not_configured')
    expect(briefingSystemHeadline(bySystem(briefing())['sdp'] as BriefingSystemView)).toBe(
      'Chưa kết nối',
    )
  })

  it('Microsoft 365 gộp ba nguồn; lỗi của một nguồn vẫn là lỗi của khu', () => {
    const s = bySystem(
      briefing({
        sources: [st('calendar', 'ok'), st('mail', 'unauthenticated'), st('teams', 'ok')],
      }),
    )
    expect(s['m365']?.state).toBe('problem')
    expect(s['m365']?.problems.map((p) => p.source)).toEqual(['mail'])
  })

  it('Microsoft 365 có lịch họp ⇒ headline đếm cuộc họp và mục cần chú ý', () => {
    const s = bySystem(
      briefing({
        sources: [st('calendar', 'ok'), st('mail', 'empty'), st('teams', 'empty')],
        agenda: [
          {
            id: 'e1',
            subject: 'Họp',
            start: null,
            end: null,
            allDay: true,
            location: null,
            online: false,
          },
        ] as DailyBriefingView['agenda'],
      }),
    )
    expect(briefingSystemHeadline(s['m365'] as BriefingSystemView)).toBe('1 cuộc họp · 0 cần chú ý')
  })

  it('trạng thái: quá hạn nói số, hết việc nói "Không có việc"', () => {
    const s = bySystem(briefing())
    expect(briefingSystemStatus(s['redmine'] as BriefingSystemView)).toEqual({
      tone: 'danger',
      text: '1 quá hạn',
    })
    const empty = bySystem(briefing({ groups: [] }))
    expect(briefingSystemStatus(empty['redmine'] as BriefingSystemView).text).toBe('Không có việc')
  })

  it('phần bị cắt được nói theo nhóm', () => {
    expect(briefingTruncationNotes(briefing())).toEqual([
      'Còn 2 việc “Trong 7 ngày tới” nữa chưa hiển thị.',
    ])
  })
})
