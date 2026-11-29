import { describe, expect, it } from 'vitest'
import type { ToolPreview } from '@nexa/shared-types'
import { DESTRUCTIVE_CONFIRM_BUTTON, destructiveDialogOptions } from './destructive-confirm.js'

const preview: ToolPreview = {
  toolName: 'confluence_delete_page',
  targetSystem: 'confluence',
  targetSystemUrl: 'https://wiki.example.com',
  action: 'Xoá vĩnh viễn trang "Quy trình phê duyệt hạn mức"',
  actingAccount: 'alice',
  payloadFields: [
    { label: 'Trang', value: 'Quy trình phê duyệt hạn mức (ID 1)' },
    { label: 'Trang con', value: 'x'.repeat(1_000) },
  ],
  changes: [],
  impactWarning: 'Không thể hoàn tác. Trang con (nếu có) cũng bị ảnh hưởng.',
  reversible: false,
  riskLevel: 'DESTRUCTIVE',
}

describe('destructiveDialogOptions (A2/A3)', () => {
  it('Enter và Esc đều là Huỷ; chỉ nút "Xoá vĩnh viễn" mới xoá', () => {
    const options = destructiveDialogOptions(preview)

    expect(options.defaultId).toBe(0)
    expect(options.cancelId).toBe(0)
    expect(options.buttons?.[0]).toBe('Huỷ')
    expect(options.buttons?.[DESTRUCTIVE_CONFIRM_BUTTON]).toBe('Xoá vĩnh viễn')
  })

  it('nêu tên đối tượng, hệ thống, tài khoản và cảnh báo — lấy từ preview của main', () => {
    const options = destructiveDialogOptions(preview)

    expect(options.message).toContain('Quy trình phê duyệt hạn mức')
    expect(options.detail).toContain('https://wiki.example.com')
    expect(options.detail).toContain('Tài khoản: alice')
    expect(options.detail).toContain('Không thể hoàn tác')
  })

  it('cắt giá trị dài — hộp thoại native không cuộn được', () => {
    const detail = destructiveDialogOptions(preview).detail ?? ''

    expect(detail).not.toContain('x'.repeat(301))
    expect(detail).toContain('…')
  })
})
