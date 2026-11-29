import type { MessageBoxOptions } from 'electron'
import type { ToolPreview } from '@nexa/shared-types'

/**
 * Bước xác nhận thứ hai cho thao tác xoá vĩnh viễn (phản biện trục 2, A2/A3).
 *
 * Hộp thoại xác nhận của renderer chỉ chứng minh "renderer đã thấy payload": `operationId` và
 * `payloadHash` mà `tool:approve` cần đều được gửi cho renderer, nên code chạy trong renderer tự
 * duyệt được. Hộp thoại native do main mở — renderer không bấm được nút của nó. Nội dung lấy từ
 * preview main đang giữ, không lấy gì từ renderer.
 */

export const DESTRUCTIVE_CONFIRM_BUTTON = 1

/** Hộp thoại native không cuộn được: mỗi giá trị bị cắt ở đây, bản đầy đủ đã có ở hộp thoại trước. */
const MAX_VALUE_CHARS = 300

export function destructiveDialogOptions(preview: ToolPreview): MessageBoxOptions {
  const lines = [
    `Hệ thống: ${preview.targetSystem}${preview.targetSystemUrl === '' ? '' : ` (${preview.targetSystemUrl})`}`,
    `Tài khoản: ${preview.actingAccount}`,
    ...preview.payloadFields.map((field) => `${field.label}: ${clip(field.value)}`),
    '',
    preview.impactWarning,
  ]
  return {
    type: 'warning',
    title: 'Xác nhận xoá vĩnh viễn',
    message: clip(preview.action),
    detail: lines.join('\n'),
    // Nút mặc định và nút Esc đều là Huỷ: Enter hay đóng hộp thoại không bao giờ xoá.
    buttons: ['Huỷ', 'Xoá vĩnh viễn'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }
}

function clip(value: string): string {
  return value.length <= MAX_VALUE_CHARS ? value : `${value.slice(0, MAX_VALUE_CHARS - 1)}…`
}
