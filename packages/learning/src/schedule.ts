import type { LearningCardSchedule, LearningGrade } from '@nexa/shared-types'

const MS_PER_MINUTE = 60_000
const MS_PER_DAY = 86_400_000

export const EASE_MIN = 1.3
export const EASE_MAX = 2.8
/** Thẻ có khoảng ôn từ ngần này ngày là "đã vững". */
export const MASTERED_INTERVAL_DAYS = 21

const FIRST_INTERVAL: Record<Exclude<LearningGrade, 'again'>, number> = {
  hard: 1,
  good: 1,
  easy: 3,
}

function clampEase(ease: number): number {
  return Math.round(Math.min(EASE_MAX, Math.max(EASE_MIN, ease)) * 100) / 100
}

function localDayIndex(ms: number, offsetMinutes: number): number {
  return Math.floor((ms + offsetMinutes * MS_PER_MINUTE) / MS_PER_DAY)
}

/** Đầu ngày địa phương thứ `dayIndex`, ra ISO UTC. */
function startOfLocalDay(dayIndex: number, offsetMinutes: number): string {
  return new Date(dayIndex * MS_PER_DAY - offsetMinutes * MS_PER_MINUTE).toISOString()
}

/**
 * Mốc "đến hạn hôm nay": thẻ có `dueAt` TRƯỚC đầu ngày mai theo giờ địa phương.
 * `timeZoneOffsetMinutes` tiêm vào để test xác định (Việt Nam là +420).
 */
export function dueCutoff(now: Date, timeZoneOffsetMinutes: number): string {
  return startOfLocalDay(
    localDayIndex(now.getTime(), timeZoneOffsetMinutes) + 1,
    timeZoneOffsetMinutes,
  )
}

/**
 * Lịch ôn tiếp theo — SM-2 rút gọn (D6). Hàm thuần: cùng trạng thái, cùng mức, cùng thời điểm thì
 * cùng kết quả. Model không tham gia.
 *
 * - `again`: khoảng ôn về 0, đến hạn ngay (quay lại trong phiên), quên +1, ease −0.2.
 * - `hard` / `good` / `easy`: nhân khoảng ôn với 1.2 / ease / ease×1.3; lần đầu là 1 / 1 / 3 ngày.
 *   Khoảng ôn làm tròn ngày và tăng ít nhất 1 ngày, để "Khó" lặp lại không bị kẹt ở cùng một ngày.
 * - Đến hạn vào đầu ngày địa phương sau khoảng ôn.
 */
export function scheduleReview(
  card: LearningCardSchedule,
  grade: LearningGrade,
  now: Date,
  timeZoneOffsetMinutes: number,
): LearningCardSchedule {
  const reviewedAt = now.toISOString()
  if (grade === 'again') {
    return {
      intervalDays: 0,
      ease: clampEase(card.ease - 0.2),
      reps: card.reps + 1,
      lapses: card.lapses + 1,
      dueAt: reviewedAt,
      lastReviewedAt: reviewedAt,
    }
  }

  const base = card.intervalDays
  const ease =
    grade === 'hard'
      ? clampEase(card.ease - 0.15)
      : grade === 'easy'
        ? clampEase(card.ease + 0.15)
        : clampEase(card.ease)
  const raw =
    grade === 'hard' ? base * 1.2 : grade === 'good' ? base * card.ease : base * card.ease * 1.3
  const intervalDays = base <= 0 ? FIRST_INTERVAL[grade] : Math.max(base + 1, Math.round(raw))

  return {
    intervalDays,
    ease,
    reps: card.reps + 1,
    lapses: card.lapses,
    dueAt: startOfLocalDay(
      localDayIndex(now.getTime(), timeZoneOffsetMinutes) + intervalDays,
      timeZoneOffsetMinutes,
    ),
    lastReviewedAt: reviewedAt,
  }
}
