import type { LearningCard, LearningLesson, LearningProgress } from '@nexa/shared-types'
import { MASTERED_INTERVAL_DAYS } from './schedule.js'

/**
 * Tiến độ bằng số đếm (D7) — không chuỗi ngày, không điểm. `cutoffIso` là `dueCutoff(now)`.
 * Thẻ tạm ngưng vẫn tính vào tổng nhưng không bao giờ đến hạn.
 */
export function computeProgress(
  lessons: readonly Pick<LearningLesson, 'completedAt'>[],
  cards: readonly Pick<LearningCard, 'dueAt' | 'intervalDays' | 'suspended'>[],
  cutoffIso: string,
): LearningProgress {
  return {
    lessonsDone: lessons.filter((lesson) => lesson.completedAt !== null).length,
    lessonsTotal: lessons.length,
    cardsDue: cards.filter((card) => !card.suspended && card.dueAt < cutoffIso).length,
    cardsMastered: cards.filter((card) => card.intervalDays >= MASTERED_INTERVAL_DAYS).length,
    cardsTotal: cards.length,
  }
}
