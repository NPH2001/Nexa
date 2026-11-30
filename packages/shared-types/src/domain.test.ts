import { describe, expect, it } from 'vitest'
import { CONNECTION_TYPES, isLlmConnection, requiresUsername } from './domain.js'
import { DEFAULT_APP_SETTINGS, DEFAULT_ORG_POLICY, orgPolicySchema } from './settings.js'
import { TOOL_PRESET_FLAGS } from './tools.js'

describe('loại kết nối Redmine/XWiki', () => {
  it('có trong CONNECTION_TYPES', () => {
    expect(CONNECTION_TYPES).toContain('redmine')
    expect(CONNECTION_TYPES).toContain('xwiki')
  })

  it('không phải LLM provider và không bắt nhập username', () => {
    for (const type of ['redmine', 'xwiki'] as const) {
      expect(isLlmConnection(type)).toBe(false)
      // Redmine xác thực bằng API key, XWiki bằng bearer token — không có username.
      expect(requiresUsername(type)).toBe(false)
    }
  })

  it('Jira/Confluence vẫn bắt nhập username', () => {
    expect(requiresUsername('jira')).toBe(true)
    expect(requiresUsername('confluence')).toBe(true)
  })

  it('ServiceDesk Plus bắt nhập tên tài khoản technician', () => {
    expect(CONNECTION_TYPES).toContain('sdp')
    expect(requiresUsername('sdp')).toBe(true)
  })
})

describe('cờ tool Redmine/XWiki', () => {
  it('settings cũ không có cờ mới vẫn nhận giá trị mặc định', () => {
    const f = DEFAULT_APP_SETTINGS.features
    expect(f.redmineRead).toBe(true)
    expect(f.redmineWrite).toBe(true)
    expect(f.redmineUpdate).toBe(true)
    expect(f.xwikiRead).toBe(true)
    expect(f.xwikiWrite).toBe(true)
  })

  it('preset read không chứa cờ ghi', () => {
    expect(TOOL_PRESET_FLAGS['redmine-read']).toEqual(['redmineRead'])
    expect(TOOL_PRESET_FLAGS['xwiki-read']).toEqual(['xwikiRead'])
    expect(TOOL_PRESET_FLAGS['all-read']).not.toContain('redmineWrite')
    expect(TOOL_PRESET_FLAGS['all-read']).not.toContain('xwikiWrite')
  })

  it('preset all chứa mọi cờ Redmine/XWiki', () => {
    for (const flag of [
      'redmineRead',
      'redmineWrite',
      'redmineUpdate',
      'xwikiRead',
      'xwikiWrite',
    ] as const) {
      expect(TOOL_PRESET_FLAGS.all).toContain(flag)
    }
  })
})

describe('policy Microsoft 365 (openspec connect-microsoft-365-and-sdp)', () => {
  const ids = {
    clientId: '11111111-2222-4333-8444-555555555555',
    tenantId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  }

  it('mặc định không có app registration ⇒ not_configured', () => {
    expect(DEFAULT_ORG_POLICY.microsoft365).toBeUndefined()
  })

  it('nhận clientId/tenantId dạng GUID, từ chối giá trị khác', () => {
    expect(orgPolicySchema.parse({ microsoft365: ids }).microsoft365).toEqual(ids)
    expect(
      orgPolicySchema.safeParse({ microsoft365: { ...ids, tenantId: 'common' } }).success,
    ).toBe(false)
  })
})

describe('cờ công việc tự động', () => {
  it('mặc định tắt', () => {
    expect(DEFAULT_APP_SETTINGS.features.startupTasks).toBe(false)
  })
})

describe('cờ Tự học', () => {
  it('mặc định tắt', () => {
    expect(DEFAULT_APP_SETTINGS.features.learningSpace).toBe(false)
  })
})
