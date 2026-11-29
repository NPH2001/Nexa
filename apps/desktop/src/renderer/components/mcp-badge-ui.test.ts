import { describe, expect, it } from 'vitest'
import type { McpStatusEvent } from '@nexa/shared-types/renderer'
import { mcpBadgeText } from './mcp-badge-ui.js'

describe('mcpBadgeText', () => {
  it('sẵn sàng: nhãn ngắn có số công cụ, câu đầy đủ giữ nguyên nghĩa', () => {
    expect(mcpBadgeText({ state: 'ready', toolCount: 6 } as McpStatusEvent)).toEqual({
      short: 'Jira/Confluence · 6 công cụ',
      full: 'Jira/Confluence sẵn sàng (6 công cụ)',
    })
  })

  it('chưa có sự kiện nào thì coi là chưa cấu hình', () => {
    expect(mcpBadgeText(null).full).toBe('Chưa cấu hình Jira/Confluence')
  })

  it('mọi trạng thái đều có nhãn ngắn không quá 32 ký tự để nằm trên một dòng', () => {
    for (const state of ['ready', 'starting', 'error', 'stopped'] as const) {
      const text = mcpBadgeText({ state, toolCount: 99 } as McpStatusEvent)
      expect(text.short.length).toBeLessThanOrEqual(32)
      expect(text.full).not.toBe('')
    }
  })
})
