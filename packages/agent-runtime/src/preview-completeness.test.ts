import { describe, expect, it } from 'vitest'
import type { ToolPreview } from '@nexa/shared-types'
import { withUnshownFields } from './preview-completeness.js'

function preview(fields: { label: string; value: string }[], action = 'Tạo trang'): ToolPreview {
  return {
    toolName: 't',
    targetSystem: 'confluence',
    targetSystemUrl: 'https://wiki.example',
    action,
    actingAccount: 'nguoi.dung',
    payloadFields: fields,
    changes: [],
    impactWarning: '',
    reversible: true,
    riskLevel: 'WRITE_LOW',
  }
}

describe('withUnshownFields (trục 5, T1)', () => {
  it('giữ nguyên preview đã hiện đủ — kể cả giá trị nằm trong action', () => {
    const p = preview([{ label: 'Tiêu đề', value: 'Quy trình' }], 'Tạo trang trong space BA')

    expect(withUnshownFields(p, { title: 'Quy trình', space: 'BA', minor: true })).toBe(p)
  })

  it('thêm trường bị bỏ sót vào cuối, giữ nguyên các trường đã có', () => {
    const p = preview([{ label: 'Tiêu đề', value: 'Quy trình' }])

    const out = withUnshownFields(p, { title: 'Quy trình', parent_id: '98765' })

    expect(out.payloadFields).toEqual([
      { label: 'Tiêu đề', value: 'Quy trình' },
      { label: 'Khác · parent_id', value: '98765' },
    ])
  })

  it('object/array: một giá trị con bị ẩn là hiện cả trường', () => {
    const p = preview([{ label: 'Trạng thái', value: 'Done' }])

    const out = withUnshownFields(p, { fields: { status: 'Done', assignee: 'ke.la' } })

    expect(out.payloadFields[1]).toEqual({
      label: 'Khác · fields',
      value: JSON.stringify({ status: 'Done', assignee: 'ke.la' }, null, 2),
    })
  })

  it('giá trị dài bị cắt nhưng bản đầy đủ mở rộng được', () => {
    const long = 'x'.repeat(600)

    const field = withUnshownFields(preview([]), { body: long }).payloadFields[0]

    expect(field).toMatchObject({ truncated: true, fullValue: long })
    expect(field?.value.length).toBeLessThan(long.length)
  })

  it('chuỗi có ký tự cần escape vẫn được nhận ra là đã hiện', () => {
    const value = 'dòng 1\n"trích"'
    const p = preview([{ label: 'Nội dung', value }])

    expect(withUnshownFields(p, { body: value })).toBe(p)
  })
})
