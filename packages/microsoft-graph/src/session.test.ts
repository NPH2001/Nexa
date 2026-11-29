import { describe, expect, it } from 'vitest'
import { DEFAULT_APP_SETTINGS, ERROR_CODES, type FeatureFlags } from '@nexa/shared-types'
import type { FetchLike } from '@nexa/work-mcp-servers'
import { testLogger } from '../../../tests/support/factories.js'
import { M365Auth, type MsalClientLike } from './auth.js'
import { M365Session } from './session.js'

const ACCOUNT = { homeAccountId: 'h', username: 'a@corp.vn', name: 'A' }
const msal: MsalClientLike = {
  getAllAccounts: () => Promise.resolve([]),
  acquireTokenSilent: () => Promise.resolve({ accessToken: 't', account: ACCOUNT }),
  acquireTokenInteractive: () => Promise.resolve({ accessToken: 't', account: ACCOUNT }),
  signOut: () => Promise.resolve(),
}

function session(features: Partial<FeatureFlags> = {}) {
  const { logger } = testLogger()
  const calls: string[] = []
  const fetch: FetchLike = (url) => {
    calls.push(url)
    return Promise.resolve({ status: 200, text: () => Promise.resolve('{}') })
  }
  const flags = { ...DEFAULT_APP_SETTINGS.features, ...features }
  const auth = new M365Auth({
    client: msal,
    brokerAvailable: true,
    features: () => flags,
    windowHandle: () => undefined,
    logger,
  })
  const s = new M365Session({ auth, fetch, timeZone: 'UTC', features: () => flags, logger })
  return { s, auth, calls }
}

const names = (s: M365Session): string[] => s.source.availableTools().map((d) => d.name)

describe('M365Session', () => {
  it('chưa kết nối: không công bố tool nào', () => {
    const { s } = session()
    expect(names(s)).toEqual([])
    expect(s.unavailableCode).toBe(ERROR_CODES.M365_AUTH_REQUIRED)
  })

  it('cờ gửi mặc định tắt: chỉ tool đọc trong khối tools', async () => {
    const { s, auth } = session()
    await auth.connect()
    expect(names(s)).toEqual([
      'outlook_search_messages',
      'outlook_get_message',
      'outlook_list_events',
      'teams_list_chats',
      'teams_list_chat_messages',
    ])
    expect(() => s.source.resolveCallable('outlook_send_mail')).toThrow(
      expect.objectContaining({ code: ERROR_CODES.TOOL_NOT_ALLOWED }),
    )
  })

  it('bật cờ gửi: tool ghi xuất hiện; tài khoản hành động là UPN', async () => {
    const { s, auth } = session({ outlookSend: true, teamsSend: true })
    await auth.connect()
    expect(names(s)).toContain('outlook_send_mail')
    expect(names(s)).toContain('teams_send_chat_message')
    expect(s.source.actingAccount('outlook')).toBe('a@corp.vn')
  })

  it('tool không có trong danh mục (xoá mail, đọc channel) ⇒ TOOL_NOT_ALLOWED, không request nào tới Graph', async () => {
    const { s, auth, calls } = session()
    await auth.connect()
    for (const name of ['outlook_delete_message', 'teams_list_channel_messages']) {
      expect(() => s.source.resolveCallable(name)).toThrow(
        expect.objectContaining({ code: ERROR_CODES.TOOL_NOT_ALLOWED }),
      )
    }
    expect(calls).toEqual([])
  })
})
