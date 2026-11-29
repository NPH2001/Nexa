import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { isExternalUrlAllowed, windowBackgroundColor } from './window.js'

const nativeTheme = vi.hoisted(() => ({ shouldUseDarkColors: false }))

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  nativeTheme,
  session: {},
  shell: {},
}))

describe('windowBackgroundColor', () => {
  it('chọn thẳng màu của chủ đề người dùng đặt, không hỏi hệ điều hành', () => {
    nativeTheme.shouldUseDarkColors = true
    expect(windowBackgroundColor('light')).toBe('#f5f9fe')
    nativeTheme.shouldUseDarkColors = false
    expect(windowBackgroundColor('dark')).toBe('#0d1220')
  })

  it('theo hệ điều hành khi người dùng chọn "system"', () => {
    nativeTheme.shouldUseDarkColors = true
    expect(windowBackgroundColor('system')).toBe('#0d1220')
    nativeTheme.shouldUseDarkColors = false
    expect(windowBackgroundColor('system')).toBe('#f5f9fe')
  })

  it('khớp `--bg` sáng rồi tối trong styles.css, để mở app không loé màu khác', () => {
    const css = readFileSync(join(import.meta.dirname, '../renderer/styles.css'), 'utf8')
    const backgrounds = [...css.matchAll(/--bg:\s*(#[0-9a-f]{6});/gi)].map((m) => m[1])
    expect(backgrounds).toEqual([windowBackgroundColor('light'), windowBackgroundColor('dark')])
  })
})

/**
 * Lỗi đã biết — phản biện trục 1, F5. `it.fails` xanh khi lỗi còn đó; sửa xong thì gỡ `.fails`.
 *
 * `policy.json` phát hành với `allowedDomains: []`, và allowlist rỗng nghĩa là mở mọi https. Nội
 * dung bị chèn chỉ dẫn (mail, ticket, trang wiki) có thể khiến model sinh link mang dữ liệu trong
 * query; một cú click là dữ liệu rời máy. Handler chặt hơn ở `index.ts` (chỉ host đã cấu hình) bị
 * handler của cửa sổ này đặt sau ghi đè, nên không có tác dụng với cửa sổ chính.
 */
describe('isExternalUrlAllowed (lỗi đã biết F5)', () => {
  it.fails('allowlist rỗng không mở link tới host lạ', () => {
    expect(isExternalUrlAllowed('https://attacker.example/c?d=han-muc-2-ty', [])).toBe(false)
  })
})
