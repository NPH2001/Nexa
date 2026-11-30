import { describe, expect, it } from 'vitest'
import type { LearningCardSchedule } from '@nexa/shared-types'
import { EASE_MAX, EASE_MIN, dueCutoff, scheduleReview } from './schedule.js'

const VN = 420
// 2026-03-10 09:30 giờ Việt Nam.
const NOW = new Date('2026-03-10T02:30:00.000Z')
const fresh: LearningCardSchedule = {
  intervalDays: 0,
  ease: 2.5,
  reps: 0,
  lapses: 0,
  dueAt: NOW.toISOString(),
  lastReviewedAt: null,
}

describe('scheduleReview', () => {
  it('thẻ mới chấm "Được" đến hạn đầu ngày mai giờ địa phương', () => {
    const next = scheduleReview(fresh, 'good', NOW, VN)
    expect(next.intervalDays).toBe(1)
    expect(next.dueAt).toBe('2026-03-10T17:00:00.000Z')
    expect(next.reps).toBe(1)
  })

  it('thẻ mới chấm "Dễ" là 3 ngày và tăng ease', () => {
    const next = scheduleReview(fresh, 'easy', NOW, VN)
    expect(next.intervalDays).toBe(3)
    expect(next.ease).toBeCloseTo(2.65)
  })

  it('"Quên" đưa thẻ về trong phiên, tăng số lần quên', () => {
    const next = scheduleReview({ ...fresh, intervalDays: 10, reps: 4 }, 'again', NOW, VN)
    expect(next).toMatchObject({ intervalDays: 0, lapses: 1, dueAt: NOW.toISOString() })
    expect(next.ease).toBeCloseTo(2.3)
    expect(next.dueAt < dueCutoff(NOW, VN)).toBe(true)
  })

  it('"Được" nhân với ease, "Khó" vẫn tiến ít nhất một ngày', () => {
    expect(
      scheduleReview({ ...fresh, intervalDays: 4, reps: 2 }, 'good', NOW, VN).intervalDays,
    ).toBe(10)
    expect(
      scheduleReview({ ...fresh, intervalDays: 1, reps: 1 }, 'hard', NOW, VN).intervalDays,
    ).toBe(2)
  })

  it('ease bị kẹp trong [1.3, 2.8]', () => {
    expect(scheduleReview({ ...fresh, ease: 1.35 }, 'again', NOW, VN).ease).toBe(EASE_MIN)
    expect(scheduleReview({ ...fresh, ease: 2.75 }, 'easy', NOW, VN).ease).toBe(EASE_MAX)
  })

  it('cùng trạng thái, cùng mức, cùng thời điểm thì cùng kết quả', () => {
    const card = { ...fresh, intervalDays: 6, ease: 2.1, reps: 3 }
    expect(scheduleReview(card, 'good', NOW, VN)).toEqual(
      scheduleReview({ ...card }, 'good', NOW, VN),
    )
  })
})

describe('dueCutoff', () => {
  it('là đầu ngày mai theo giờ địa phương', () => {
    expect(dueCutoff(NOW, VN)).toBe('2026-03-10T17:00:00.000Z')
    // 23:30 giờ VN vẫn thuộc ngày 10.
    expect(dueCutoff(new Date('2026-03-10T16:30:00.000Z'), VN)).toBe('2026-03-10T17:00:00.000Z')
  })
})
