import { describe, expect, it } from 'vitest'
import type { Commitment } from '@nexa/shared-types/renderer'
import {
  commitmentMetaItems,
  dateTimeLocalToIso,
  describeCaseLinkChange,
  draftFromCommitment,
  draftToPayload,
  emptyCommitmentDraft,
  splitCaseWork,
  validateCommitmentDraft,
  formatCommitmentDate,
  getCommitmentAttention,
  sortCommitmentsForToday,
  toDateTimeLocalValue,
} from './commitment-ui.js'

const makeCommitment = (overrides: Partial<Commitment> = {}): Commitment => ({
  id: '00000000-0000-4000-8000-000000000111',
  profileId: 'profile-test',
  title: 'Commitment',
  nextAction: null,
  status: 'active',
  dueAt: null,
  checkInAt: null,
  completedAt: null,
  sourceConversationId: null,
  caseId: null,
  dataScope: 'standard',
  createdBy: 'user',
  createdAt: '2026-08-26T00:00:00.000Z',
  updatedAt: '2026-08-26T00:00:00.000Z',
  ...overrides,
})

describe('commitment attention', () => {
  const now = new Date('2026-08-27T10:00:00.000Z')

  it('explains overdue due dates without an opaque score', () => {
    expect(
      getCommitmentAttention(makeCommitment({ dueAt: '2026-08-27T09:59:00.000Z' }), now),
    ).toMatchObject({ tone: 'overdue', label: 'Đã quá hạn', sortRank: 0 })
  })

  it('prioritizes overdue, check-in and blocked work while hiding paused/completed items', () => {
    const sorted = sortCommitmentsForToday(
      [
        makeCommitment({ id: 'normal', updatedAt: '2026-08-27T09:00:00.000Z' }),
        makeCommitment({
          id: 'check-in',
          checkInAt: '2026-08-27T09:00:00.000Z',
        }),
        makeCommitment({ id: 'blocked', status: 'blocked' }),
        makeCommitment({ id: 'overdue', dueAt: '2026-08-26T10:00:00.000Z' }),
        makeCommitment({ id: 'paused', status: 'paused' }),
        makeCommitment({ id: 'completed', status: 'completed' }),
      ],
      now,
    )

    expect(sorted.map((item) => item.id)).toEqual(['overdue', 'check-in', 'blocked', 'normal'])
  })

  it('round-trips datetime-local values through an ISO timestamp', () => {
    const iso = '2026-08-27T10:30:00.000Z'
    expect(dateTimeLocalToIso(toDateTimeLocalValue(iso))).toBe(iso)
    expect(dateTimeLocalToIso('')).toBeNull()
  })

  it('formatCommitmentDate ghi "Không đặt" khi chưa có mốc, ngược lại hiện ngày giờ đầy đủ', () => {
    expect(formatCommitmentDate(null)).toBe('Không đặt')
    expect(formatCommitmentDate(new Date(2026, 10, 9, 9, 5).toISOString())).toBe('09:05 09/11/2026')
  })
})

describe('bản nháp cam kết dùng chung (connect-today-commitments-and-cases)', () => {
  const CASE_A = '00000000-0000-4000-8000-00000000000a'
  const CASE_B = '00000000-0000-4000-8000-00000000000b'
  const titles: Record<string, string> = { [CASE_A]: 'Hồ sơ A', [CASE_B]: 'Hồ sơ B' }
  const caseTitle = (id: string): string => titles[id] ?? 'Hồ sơ'

  it('bản nháp tạo từ hồ sơ cố định caseId và payload tạo mới mang caseId', () => {
    const draft = { ...emptyCommitmentDraft(CASE_A), title: '  Bổ sung sao kê  ' }
    expect(validateCommitmentDraft(draft)).toBeNull()
    expect(draftToPayload(draft)).toMatchObject({ title: 'Bổ sung sao kê', caseId: CASE_A })
  })

  it('bản nháp tạo thường không gửi caseId để không đụng gate quan hệ', () => {
    const payload = draftToPayload({ ...emptyCommitmentDraft(), title: 'Việc riêng' })
    expect(payload).not.toHaveProperty('caseId')
  })

  it('sửa nội dung mà không đổi hồ sơ thì không gửi caseId', () => {
    const commitment = makeCommitment({ caseId: CASE_A })
    const payload = draftToPayload(
      { ...draftFromCommitment(commitment), title: 'Đổi tên' },
      commitment.caseId,
    )
    expect(payload).not.toHaveProperty('caseId')
  })

  it('chuyển và gỡ liên kết gửi caseId mới hoặc null', () => {
    const commitment = makeCommitment({ caseId: CASE_A })
    const draft = draftFromCommitment(commitment)
    expect(draftToPayload({ ...draft, caseId: CASE_B }, CASE_A)).toMatchObject({ caseId: CASE_B })
    expect(draftToPayload({ ...draft, caseId: '' }, CASE_A)).toMatchObject({ caseId: null })
  })

  it('nêu hồ sơ cũ/mới trước khi lưu', () => {
    expect(describeCaseLinkChange(CASE_A, CASE_A, caseTitle)).toBeNull()
    expect(describeCaseLinkChange(null, CASE_A, caseTitle)).toContain('Hồ sơ A')
    expect(describeCaseLinkChange(CASE_A, null, caseTitle)).toContain('vẫn được giữ')
    const move = describeCaseLinkChange(CASE_A, CASE_B, caseTitle)
    expect(move).toContain('Hồ sơ A')
    expect(move).toContain('Hồ sơ B')
  })

  it('tách việc mở và việc đã xong, giữ thứ tự từ main', () => {
    const first = makeCommitment({ id: '1', status: 'blocked' })
    const done = makeCommitment({ id: '2', status: 'completed' })
    const second = makeCommitment({ id: '3' })
    expect(splitCaseWork([first, done, second])).toEqual({
      open: [first, second],
      completed: [done],
    })
  })
})

describe('commitmentMetaItems (list-first-editors D5)', () => {
  const keys = (items: ReturnType<typeof commitmentMetaItems>) => items.map((item) => item.key)

  it('chưa đặt gì ⇒ chỉ còn thời điểm cập nhật, không có "Không đặt"', () => {
    const items = commitmentMetaItems(makeCommitment(), { sourceTitle: null, caseTitle: null })
    expect(keys(items)).toEqual(['updated'])
    expect(items.map((item) => item.text).join(' ')).not.toMatch(/Không đặt|Không gắn/)
  })

  it('đủ thông tin ⇒ đúng thứ tự hạn, check-in, nguồn, hồ sơ, cập nhật', () => {
    const items = commitmentMetaItems(
      makeCommitment({
        dueAt: '2026-11-28T03:00:00.000Z',
        checkInAt: '2026-11-27T03:00:00.000Z',
        sourceConversationId: 'conv-1',
        caseId: 'case-1',
      }),
      { sourceTitle: 'Lập kế hoạch pilot', caseTitle: 'Hồ sơ KYC' },
    )
    expect(keys(items)).toEqual(['due', 'checkIn', 'source', 'case', 'updated'])
    expect(items[0]?.text).toMatch(/^Hạn /)
    expect(items[2]).toMatchObject({ text: 'Lập kế hoạch pilot', conversationId: 'conv-1' })
    expect(items[3]).toMatchObject({ text: 'Hồ sơ KYC', caseId: 'case-1' })
  })

  it('hội thoại nguồn đã bị xoá vẫn được nói ra, không có đường mở', () => {
    const items = commitmentMetaItems(makeCommitment({ sourceConversationId: 'conv-gone' }), {
      sourceTitle: null,
      caseTitle: null,
    })
    expect(items[0]).toEqual({
      key: 'source',
      text: 'Hội thoại nguồn đã bị xoá',
      conversationId: null,
    })
  })

  it('có hồ sơ nhưng không được hiện (BA tắt) ⇒ không có mục hồ sơ', () => {
    const items = commitmentMetaItems(makeCommitment({ caseId: 'case-1' }), {
      sourceTitle: null,
      caseTitle: null,
    })
    expect(keys(items)).toEqual(['updated'])
  })
})
