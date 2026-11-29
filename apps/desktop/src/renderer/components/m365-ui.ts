import type { M365State, M365Status } from '@nexa/shared-types/renderer'

/** Câu mô tả trạng thái kết nối Microsoft 365. Tách khỏi component để test được không cần React. */
export const M365_STATE_LABELS: Readonly<Record<M365State, string>> = {
  not_configured: 'Cần IT cấu hình: chính sách tổ chức chưa có app registration Microsoft 365.',
  unsupported_platform: 'Chỉ hỗ trợ Windows — kết nối dùng tài khoản đang đăng nhập máy (WAM).',
  disconnected: 'Chưa kết nối.',
  connecting: 'Đang kết nối…',
  connected: 'Đã kết nối.',
  unauthenticated: 'Phiên đã hết hạn hoặc cần xác nhận lại. Bấm "Kết nối" để đăng nhập lại.',
  error: 'Kết nối lỗi.',
}

/** Lý do nút "Kết nối" bị vô hiệu hoá; undefined = bấm được. */
export function m365ConnectDisabledReason(status: M365Status | null): string | undefined {
  if (status === null || status.state === 'connecting') return 'Đang tải trạng thái…'
  if (status.state === 'not_configured' || status.state === 'unsupported_platform') {
    return M365_STATE_LABELS[status.state]
  }
  if (status.state === 'connected') return 'Đã kết nối.'
  return undefined
}

export function m365CanDisconnect(status: M365Status | null): boolean {
  return (
    status?.state === 'connected' ||
    status?.state === 'unauthenticated' ||
    status?.state === 'error'
  )
}
