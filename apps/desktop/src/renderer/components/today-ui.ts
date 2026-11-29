import type { CheckInSuggestion } from '@nexa/shared-types/renderer'

/**
 * Logic thuần của màn Hôm nay: lời chào, câu chữ check-in, bố cục. Không DOM, để test được.
 */

export function greetingForHour(hour: number): string {
  if (hour < 11) return 'Chào buổi sáng'
  if (hour < 18) return 'Chào buổi chiều'
  return 'Chào buổi tối'
}

export function describeCheckInReason(
  triggerKind: CheckInSuggestion['triggerKind'],
  triggerAt: string,
): string {
  return triggerKind === 'due'
    ? `Đến hạn từ ${formatRelativeDate(triggerAt)}`
    : `Đã tới lúc check-in từ ${formatRelativeDate(triggerAt)}`
}

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return `hôm nay lúc ${date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
  }
  return date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export interface CheckInPlacementInput {
  readonly loading: boolean
  readonly failed: boolean
  readonly enabled: boolean
  readonly pendingCount: number
}

/**
 * Khối check-in đứng ở đâu. `top` là ngay dưới lời chào, trước bản tin. `compact` là một dòng ở
 * cuối trang.
 *
 * - Lỗi tải: lên trên, vì người dùng cần thấy và thử lại.
 * - Đã bật và có check-in chờ: lên trên, kể cả lúc đang tải lại (dữ liệu cũ vẫn còn), để khối không
 *   nhảy chỗ mỗi lần main báo thay đổi.
 * - Còn lại (đang tắt, không có gì chờ, hoặc lần tải đầu chưa biết bật hay tắt): thu gọn. Nhắc việc
 *   mặc định tắt, nên đặt lần tải đầu ở trên sẽ làm trang giật xuống với đa số người dùng.
 */
export function checkInPlacement(input: CheckInPlacementInput): 'top' | 'compact' {
  if (input.failed) return 'top'
  if (input.enabled && input.pendingCount > 0) return 'top'
  return 'compact'
}
