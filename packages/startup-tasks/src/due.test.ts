import { describe, expect, it } from 'vitest'
import { isDue } from './due.js'

const VN = 420
const NOW = new Date('2026-11-29T07:00:00Z') // 14:00 ngày 29 giờ VN

describe('isDue', () => {
  it('chưa chạy lần nào thì đến lượt', () => {
    expect(isDue(null, NOW, VN)).toBe(true)
  })

  it('đã chạy thành công hoặc một phần hôm nay thì không chạy lại', () => {
    const finishedAt = '2026-11-29T01:00:00Z' // 08:00 ngày 29 VN
    expect(isDue({ status: 'ok', finishedAt }, NOW, VN)).toBe(false)
    expect(isDue({ status: 'partial', finishedAt }, NOW, VN)).toBe(false)
  })

  it('lượt hôm nay hỏng hoàn toàn thì chạy lại', () => {
    expect(isDue({ status: 'failed', finishedAt: '2026-11-29T01:00:00Z' }, NOW, VN)).toBe(true)
  })

  it('lượt gần nhất thuộc hôm qua theo giờ máy thì đến lượt', () => {
    // 23:30 ngày 28 giờ VN — cùng ngày UTC với NOW nhưng khác ngày địa phương.
    expect(isDue({ status: 'ok', finishedAt: '2026-11-28T16:30:00Z' }, NOW, VN)).toBe(true)
  })
})
