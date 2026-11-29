import type { StartupTaskRun } from '@nexa/shared-types'
import { localDayIndex } from './select.js'

/**
 * Công việc có đến lượt chạy lúc mở app không (openspec `add-startup-tasks`).
 *
 * Tối đa một lượt mỗi ngày địa phương. Ngoại lệ duy nhất: lượt hôm nay hỏng ở MỌI feed — chạy
 * lại khi mở app là cách tự khôi phục rẻ nhất (mạng công ty thường chưa sẵn lúc vừa bật máy).
 */
export function isDue(
  lastRun: Pick<StartupTaskRun, 'status' | 'finishedAt'> | null,
  now: Date,
  timeZoneOffsetMinutes: number,
): boolean {
  if (lastRun === null) return true
  const finishedMs = Date.parse(lastRun.finishedAt)
  if (Number.isNaN(finishedMs)) return true
  const sameDay =
    localDayIndex(finishedMs, timeZoneOffsetMinutes) ===
    localDayIndex(now.getTime(), timeZoneOffsetMinutes)
  return !sameDay || lastRun.status === 'failed'
}
