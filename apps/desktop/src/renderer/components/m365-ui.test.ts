import { describe, expect, it } from 'vitest'
import { m365CanDisconnect, m365ConnectDisabledReason } from './m365-ui.js'

describe('m365-ui', () => {
  it('chưa cấu hình hoặc không phải Windows: nút Kết nối bị khoá kèm lý do', () => {
    expect(m365ConnectDisabledReason({ state: 'not_configured' })).toContain('Cần IT cấu hình')
    expect(m365ConnectDisabledReason({ state: 'unsupported_platform' })).toContain(
      'Chỉ hỗ trợ Windows',
    )
    expect(m365ConnectDisabledReason(null)).toBeDefined()
  })

  it('chưa kết nối, hết phiên hoặc lỗi: bấm Kết nối được', () => {
    for (const state of ['disconnected', 'unauthenticated', 'error'] as const) {
      expect(m365ConnectDisabledReason({ state })).toBeUndefined()
    }
  })

  it('chỉ hiện Ngắt kết nối khi có phiên để gỡ', () => {
    expect(m365CanDisconnect({ state: 'connected' })).toBe(true)
    expect(m365CanDisconnect({ state: 'unauthenticated' })).toBe(true)
    expect(m365CanDisconnect({ state: 'disconnected' })).toBe(false)
    expect(m365CanDisconnect({ state: 'not_configured' })).toBe(false)
  })
})
