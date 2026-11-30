import { describe, expect, it } from 'vitest'
import { computeProgress } from './progress.js'

describe('computeProgress', () => {
  it('đếm bài đã học, thẻ đến hạn và thẻ đã vững', () => {
    const cutoff = '2026-03-10T17:00:00.000Z'
    const progress = computeProgress(
      [{ completedAt: '2026-03-01T00:00:00.000Z' }, { completedAt: null }],
      [
        { dueAt: '2026-03-10T02:00:00.000Z', intervalDays: 0, suspended: false },
        { dueAt: '2026-03-10T02:00:00.000Z', intervalDays: 3, suspended: true },
        { dueAt: '2026-04-30T17:00:00.000Z', intervalDays: 21, suspended: false },
      ],
      cutoff,
    )
    expect(progress).toEqual({
      lessonsDone: 1,
      lessonsTotal: 2,
      cardsDue: 1,
      cardsMastered: 1,
      cardsTotal: 3,
    })
  })
})
