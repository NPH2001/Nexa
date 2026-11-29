import { describe, expect, it } from 'vitest'
import { editorOpen, showEditorToggle } from './editor-disclosure-ui.js'

const base = { requested: false, editing: false, listEmpty: false, loading: false }

describe('editorOpen', () => {
  it('đã có mục và chưa bấm gì ⇒ đóng', () => {
    expect(editorOpen(base)).toBe(false)
  })

  it('bấm nút mở ⇒ mở', () => {
    expect(editorOpen({ ...base, requested: true })).toBe(true)
  })

  it('đang sửa ⇒ mở, kể cả khi chưa bấm nút mở', () => {
    expect(editorOpen({ ...base, editing: true })).toBe(true)
  })

  it('danh sách đang dùng trống ⇒ mở sẵn', () => {
    expect(editorOpen({ ...base, listEmpty: true })).toBe(true)
  })

  it('đang tải ⇒ không tự mở dù danh sách (chưa có) trống', () => {
    expect(editorOpen({ ...base, listEmpty: true, loading: true })).toBe(false)
  })
})

describe('showEditorToggle', () => {
  it('chỉ hiện khi đã tải xong và danh sách có mục', () => {
    expect(showEditorToggle({ listEmpty: false, loading: false })).toBe(true)
    expect(showEditorToggle({ listEmpty: true, loading: false })).toBe(false)
    expect(showEditorToggle({ listEmpty: false, loading: true })).toBe(false)
  })
})
