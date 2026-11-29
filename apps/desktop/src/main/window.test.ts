import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { session } from 'electron'
import type { Logger } from '@nexa/observability'
import { applySessionHardening, isLocalRendererRequest, windowBackgroundColor } from './window.js'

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

describe('isLocalRendererRequest (lớp chặn mạng thứ hai, T2)', () => {
  it.each([
    'nexa://app/index.html',
    'file:///C:/Program%20Files/Nexa/resources/app.asar/out/renderer/index.html',
    'devtools://devtools/bundled/inspector.html',
    'blob:nexa://app/1f2e',
    'data:image/png;base64,AAAA',
  ])('cho request cục bộ: %s', (url) => {
    expect(isLocalRendererRequest(url, false)).toBe(true)
  })

  it.each([
    'https://example.com/x',
    'http://localhost:5173/',
    'nexa://app.evil.example/',
    'ws://evil.example/',
  ])('chặn ngoài chế độ dev: %s', (url) => {
    expect(isLocalRendererRequest(url, false)).toBe(false)
  })

  it('dev: cho dev server trên localhost', () => {
    expect(isLocalRendererRequest('http://localhost:5173/src/main.tsx', true)).toBe(true)
  })

  it.each([
    'http://localhost.evil.example/',
    'http://localhost@evil.example/',
    'http://user@localhost:5173/',
    'https://evil.example/?http://localhost',
  ])('dev: chặn host giả localhost: %s', (url) => {
    expect(isLocalRendererRequest(url, true)).toBe(false)
  })
})

describe('applySessionHardening chặn request của renderer (T2)', () => {
  type BeforeRequest = (d: { url: string }, cb: (r: { cancel: boolean }) => void) => void

  function harden(): BeforeRequest {
    let handler: BeforeRequest | undefined
    Object.assign(session, {
      defaultSession: {
        webRequest: {
          onHeadersReceived: vi.fn(),
          onBeforeRequest: (h: BeforeRequest) => {
            handler = h
          },
        },
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
      },
    })
    const logger = { warn: vi.fn() } as unknown as Logger
    applySessionHardening({ logger, isDevelopment: false })
    if (handler === undefined) throw new Error('onBeforeRequest chưa được gắn')
    return handler
  }

  it.each([
    ['https://evil.example/x', true],
    ['nexa://app/index.html', false],
  ])('%s ⇒ cancel %s', (url, cancel) => {
    const callback = vi.fn()
    harden()({ url }, callback)
    expect(callback).toHaveBeenCalledWith({ cancel })
  })
})
