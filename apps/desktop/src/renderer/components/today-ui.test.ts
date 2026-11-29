import { describe, expect, it } from 'vitest'
import { checkInPlacement } from './today-ui.js'

const base = { loading: false, failed: false, enabled: true, pendingCount: 0 }

describe('checkInPlacement', () => {
  it('đã bật và có check-in chờ ⇒ đứng trước bản tin', () => {
    expect(checkInPlacement({ ...base, pendingCount: 2 })).toBe('top')
  })

  it('đang tải lại khi đã có check-in chờ ⇒ giữ nguyên chỗ, không nhảy', () => {
    expect(checkInPlacement({ ...base, loading: true, pendingCount: 1 })).toBe('top')
  })

  it('tải lỗi ⇒ đứng trên để thấy và thử lại, kể cả khi chưa biết bật hay tắt', () => {
    expect(checkInPlacement({ ...base, failed: true, enabled: false })).toBe('top')
  })

  it('đang tắt ⇒ thu gọn ở cuối, dù còn suggestion cũ', () => {
    expect(checkInPlacement({ ...base, enabled: false, pendingCount: 3 })).toBe('compact')
  })

  it('đã bật nhưng không có gì chờ ⇒ thu gọn', () => {
    expect(checkInPlacement(base)).toBe('compact')
  })

  it('lần tải đầu (chưa biết bật hay tắt) ⇒ thu gọn', () => {
    expect(checkInPlacement({ ...base, loading: true, enabled: false })).toBe('compact')
  })
})
