import { describe, expect, it } from 'vitest'
import {
  DEFAULT_APP_SETTINGS,
  ERROR_CODES,
  type FeatureFlags,
  type LookupContext,
  type PreviewContext,
  type ToolDefinition,
} from '@nexa/shared-types'
import type { FetchLike } from '@nexa/work-mcp-servers'
import { testLogger } from '../../../tests/support/factories.js'
import { M365Auth, mapMsalError, scopesForFeatures, type MsalClientLike } from './auth.js'
import { secureCachePlugin } from './cache-plugin.js'
import { GraphClient, graphUrl } from './graph-client.js'
import {
  buildEventRange,
  buildGraphTools,
  buildMessageSearch,
  createGraphExecutor,
  labelRecipients,
} from './tools.js'

const TOKEN = 'eyJ0eXAiOiJKV1QifQ.fake-graph-access-token.sig'
const ACCOUNT = { homeAccountId: 'h1', username: 'a.nguyen@corp.vn', name: 'Nguyễn A' }

interface Call {
  readonly url: string
  readonly method: string
  readonly headers: Record<string, string>
  readonly body?: string
}

function fakeFetch(
  respond: (call: Call) => { status: number; body?: unknown; headers?: Record<string, string> },
) {
  const calls: Call[] = []
  const fetch: FetchLike = (url, init) => {
    const call: Call = {
      url,
      method: init.method,
      headers: init.headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
    }
    calls.push(call)
    const r = respond(call)
    return Promise.resolve({
      status: r.status,
      headers: { get: (name: string) => r.headers?.[name.toLowerCase()] ?? null },
      text: () => Promise.resolve(r.body === undefined ? '' : JSON.stringify(r.body)),
    })
  }
  return { fetch, calls }
}

const tokens = { getAccessToken: () => Promise.resolve(TOKEN) }
const graph = (fetch: FetchLike) =>
  new GraphClient({ tokens, fetch, timeZone: 'Asia/Ho_Chi_Minh', sleep: () => Promise.resolve() })

function features(over: Partial<FeatureFlags> = {}): FeatureFlags {
  return { ...DEFAULT_APP_SETTINGS.features, ...over }
}

// ── Auth ─────────────────────────────────────────────────────────────────

function fakeMsal(over: Partial<MsalClientLike> = {}) {
  const interactive: { prompt?: string; windowHandle?: Buffer }[] = []
  const client: MsalClientLike = {
    getAllAccounts: () => Promise.resolve([]),
    acquireTokenSilent: () => Promise.resolve({ accessToken: TOKEN, account: ACCOUNT }),
    acquireTokenInteractive: (req) => {
      interactive.push({
        ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
        ...(req.windowHandle !== undefined ? { windowHandle: req.windowHandle } : {}),
      })
      return Promise.resolve({ accessToken: TOKEN, account: ACCOUNT })
    },
    signOut: () => Promise.resolve(),
    ...over,
  }
  return { client, interactive }
}

function auth(client: MsalClientLike | null, brokerAvailable = true) {
  const { logger, sink } = testLogger()
  const a = new M365Auth({
    client,
    brokerAvailable,
    features: () => features(),
    windowHandle: () => Buffer.from([1, 2]),
    logger,
  })
  return { a, sink }
}

const interactionRequired = Object.assign(new Error('interaction required'), {
  name: 'InteractionRequiredAuthError',
  errorCode: 'interaction_required',
})

describe('scope theo cờ (D3)', () => {
  it('chỉ xin scope của cờ đang bật', () => {
    expect(scopesForFeatures(features({ outlookSend: false, teamsSend: false }))).toEqual([
      'User.Read',
      'offline_access',
      'Mail.Read',
      'Calendars.Read',
      'Chat.Read',
    ])
    expect(scopesForFeatures(features({ outlookSend: true }))).toContain('Mail.Send')
    expect(scopesForFeatures(features({ outlookRead: false, teamsRead: false }))).toEqual([
      'User.Read',
      'offline_access',
    ])
  })
})

describe('mapMsalError', () => {
  it('AADSTS65001 ⇒ consent; AADSTS53xxx ⇒ policy; interaction ⇒ auth required', () => {
    expect(
      mapMsalError({
        errorCode: 'invalid_grant',
        errorMessage: 'AADSTS65001: The user or administrator has not consented',
      }).code,
    ).toBe(ERROR_CODES.M365_CONSENT_REQUIRED)
    expect(mapMsalError({ errorMessage: 'AADSTS53003: blocked by Conditional Access' }).code).toBe(
      ERROR_CODES.M365_POLICY_BLOCKED,
    )
    expect(mapMsalError(interactionRequired).code).toBe(ERROR_CODES.M365_AUTH_REQUIRED)
  })

  it('safeDetail chỉ mang mã, không mang message có UPN', () => {
    const e = mapMsalError({ errorCode: 'x', errorMessage: 'AADSTS50076 for a.nguyen@corp.vn' })
    expect(JSON.stringify(e)).not.toContain('a.nguyen@corp.vn')
  })
})

describe('M365Auth', () => {
  it('không có broker ⇒ unsupported_platform; không có policy ⇒ not_configured', () => {
    expect(auth(fakeMsal().client, false).a.status.state).toBe('unsupported_platform')
    expect(auth(null).a.status.state).toBe('not_configured')
  })

  it('SSO im lặng thành công: không mở hộp thoại, hiện tài khoản', async () => {
    const msal = fakeMsal()
    const { a } = auth(msal.client)
    const status = await a.connect()
    expect(status).toEqual({
      state: 'connected',
      account: { name: 'Nguyễn A', username: 'a.nguyen@corp.vn' },
    })
    expect(msal.interactive).toEqual([{ prompt: 'none' }])
  })

  it('broker đòi tương tác ⇒ mở hộp thoại Windows gắn với cửa sổ Nexa', async () => {
    let first = true
    const interactive: unknown[] = []
    const msal = fakeMsal({
      acquireTokenInteractive: (req) => {
        interactive.push(req)
        if (first) {
          first = false
          return Promise.reject(interactionRequired)
        }
        return Promise.resolve({ accessToken: TOKEN, account: ACCOUNT })
      },
    })
    const { a } = auth(msal.client)
    await a.connect()
    expect(interactive).toHaveLength(2)
    expect(interactive[1]).toMatchObject({ windowHandle: Buffer.from([1, 2]) })
    expect(interactive[1]).not.toHaveProperty('prompt')
    expect(a.isConnected).toBe(true)
  })

  it('làm mới nền thất bại ⇒ unauthenticated, không mở hộp thoại', async () => {
    const msal = fakeMsal()
    const { a } = auth({
      ...msal.client,
      acquireTokenSilent: () => Promise.reject(interactionRequired),
    })
    await a.connect()
    const before = msal.interactive.length
    await expect(a.getAccessToken()).rejects.toMatchObject({ code: ERROR_CODES.M365_AUTH_REQUIRED })
    expect(a.status.state).toBe('unauthenticated')
    expect(msal.interactive.length).toBe(before)
  })

  it('restore dùng lại tài khoản đã nhớ, im lặng', async () => {
    const msal = fakeMsal({ getAllAccounts: () => Promise.resolve([ACCOUNT]) })
    const { a } = auth(msal.client)
    await a.restore()
    expect(a.isConnected).toBe(true)
    expect(msal.interactive).toEqual([])
  })

  it('ngắt kết nối gọi signOut cho đúng tài khoản và đóng trạng thái', async () => {
    const signedOut: unknown[] = []
    const msal = fakeMsal({
      signOut: (req) => {
        signedOut.push(req.account)
        return Promise.resolve()
      },
    })
    const { a } = auth(msal.client)
    await a.connect()
    await a.disconnect()
    expect(signedOut).toEqual([ACCOUNT])
    expect(a.status.state).toBe('disconnected')
    await expect(a.getAccessToken()).rejects.toMatchObject({ code: ERROR_CODES.M365_AUTH_REQUIRED })
  })

  it('token không vào log', async () => {
    const msal = fakeMsal()
    const { a, sink } = auth({
      ...msal.client,
      acquireTokenSilent: () => Promise.reject(interactionRequired),
    })
    await a.connect()
    await a.getAccessToken().catch(() => undefined)
    expect(sink.asText()).not.toContain(TOKEN)
  })
})

describe('secureCachePlugin', () => {
  it('nạp cache trước khi truy cập, chỉ ghi lại khi cache đổi', async () => {
    let stored: string | null = 'cache-v1'
    const writes: string[] = []
    const plugin = secureCachePlugin({
      get: () => stored,
      set: (v) => {
        stored = v
        writes.push(v)
      },
    })
    const loaded: string[] = []
    const tokenCache = {
      serialize: () => 'cache-v2',
      deserialize: (d: string) => {
        loaded.push(d)
      },
    }
    await plugin.beforeCacheAccess({ cacheHasChanged: false, tokenCache })
    await plugin.afterCacheAccess({ cacheHasChanged: false, tokenCache })
    await plugin.afterCacheAccess({ cacheHasChanged: true, tokenCache })
    expect(loaded).toEqual(['cache-v1'])
    expect(writes).toEqual(['cache-v2'])
  })
})

// ── Graph client ─────────────────────────────────────────────────────────

describe('GraphClient', () => {
  it('đúng host, Bearer dựng mỗi request, không follow redirect, có múi giờ', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 200, body: { value: [] } }))
    await graph(fetch).get('me/messages', { $top: 5 })
    expect(calls[0]?.url).toBe('https://graph.microsoft.com/v1.0/me/messages?%24top=5')
    expect(calls[0]?.headers['authorization']).toBe(`Bearer ${TOKEN}`)
    expect(calls[0]?.headers['prefer']).toBe('outlook.timezone="Asia/Ho_Chi_Minh"')
  })

  it('401 ⇒ M365_AUTH_REQUIRED; 3xx bị từ chối; lỗi không chứa token', async () => {
    const e401 = await graph(
      fakeFetch(() => ({ status: 401, body: { error: { code: 'InvalidAuthenticationToken' } } }))
        .fetch,
    )
      .get('me')
      .catch((e: unknown) => e)
    expect(e401).toMatchObject({ code: ERROR_CODES.M365_AUTH_REQUIRED })
    expect(JSON.stringify(e401)).not.toContain(TOKEN)
    await expect(graph(fakeFetch(() => ({ status: 302 })).fetch).get('me')).rejects.toMatchObject({
      safeDetail: expect.stringContaining('redirect refused'),
    })
  })

  it('READ gặp 429 thử lại đúng một lần theo Retry-After', async () => {
    let n = 0
    const { fetch, calls } = fakeFetch(() =>
      n++ === 0
        ? { status: 429, headers: { 'retry-after': '1' } }
        : { status: 200, body: { ok: true } },
    )
    await expect(graph(fetch).get('me')).resolves.toEqual({ ok: true })
    expect(calls).toHaveLength(2)
  })

  it('lệnh ghi gặp 429 không tự thử lại', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 429, headers: { 'retry-after': '1' } }))
    await expect(graph(fetch).post('me/sendMail', {})).rejects.toMatchObject({
      code: ERROR_CODES.UPSTREAM_UNAVAILABLE,
    })
    expect(calls).toHaveLength(1)
  })

  it('202 không có body là thành công', async () => {
    await expect(
      graph(fakeFetch(() => ({ status: 202 })).fetch).post('me/sendMail', {}),
    ).resolves.toEqual({})
  })

  it('graphUrl mã hoá query', () => {
    expect(graphUrl('/me/messages', { $search: '"a b"' })).toBe(
      'https://graph.microsoft.com/v1.0/me/messages?%24search=%22a%20b%22',
    )
  })
})

// ── Danh mục tool ────────────────────────────────────────────────────────

describe('danh mục tool Microsoft 365 (D5)', () => {
  const registry = buildGraphTools()
  const byName = (n: string): ToolDefinition => {
    const d = registry.find((t) => t.name === n)
    if (d === undefined) throw new Error(n)
    return d
  }

  it('đúng tám tool, mức rủi ro và cờ; không có xoá/di chuyển/sự kiện/đính kèm/channel', () => {
    expect(registry.map((d) => [d.name, d.targetSystem, d.riskLevel, d.requiredFeature])).toEqual([
      ['outlook_search_messages', 'outlook', 'READ', 'outlookRead'],
      ['outlook_get_message', 'outlook', 'READ', 'outlookRead'],
      ['outlook_list_events', 'outlook', 'READ', 'outlookRead'],
      ['teams_list_chats', 'teams', 'READ', 'teamsRead'],
      ['teams_list_chat_messages', 'teams', 'READ', 'teamsRead'],
      ['outlook_send_mail', 'outlook', 'WRITE_HIGH', 'outlookSend'],
      ['outlook_reply_message', 'outlook', 'WRITE_HIGH', 'outlookSend'],
      ['teams_send_chat_message', 'teams', 'WRITE_HIGH', 'teamsSend'],
    ])
    expect(
      registry
        .filter((d) => d.riskLevel !== 'READ')
        .every((d) => d.buildPreview !== undefined && d.lookupResult !== undefined),
    ).toBe(true)
    expect(DEFAULT_APP_SETTINGS.features.outlookSend).toBe(false)
    expect(DEFAULT_APP_SETTINGS.features.teamsSend).toBe(false)
  })

  it('id không thể đổi endpoint', () => {
    expect(
      byName('outlook_get_message').inputSchema.safeParse({ message_id: '../../users/x' }).success,
    ).toBe(false)
    expect(
      byName('teams_list_chat_messages').inputSchema.safeParse({ chat_id: '19:abc_def@thread.v2' })
        .success,
    ).toBe(true)
    expect(
      byName('teams_list_chat_messages').inputSchema.safeParse({ chat_id: 'teams/123/channels' })
        .success,
    ).toBe(false)
  })

  it('gửi mail: người nhận phải là địa chỉ mail', () => {
    const schema = byName('outlook_send_mail').inputSchema
    expect(schema.safeParse({ to: ['x@corp.vn'], subject: 's', body: 'b' }).success).toBe(true)
    expect(schema.safeParse({ to: ['not an email'], subject: 's', body: 'b' }).success).toBe(false)
  })

  it('đọc mail dài: chỉ text, đã cắt, không HTML', () => {
    const long = '<p>' + 'x'.repeat(8000) + '</p>'
    const summary = byName('outlook_get_message').summarizeResult?.({
      id: '1',
      subject: 'S',
      body: { contentType: 'html', content: long },
    })
    expect(summary?.forModel).toContain('đã cắt')
    expect(summary?.forModel).not.toContain('<p>')
  })

  it('tin Teams: bỏ tin hệ thống và tin đã xoá, chuyển HTML về text', () => {
    const summary = byName('teams_list_chat_messages').summarizeResult?.({
      value: [
        {
          id: '1',
          messageType: 'message',
          deletedDateTime: null,
          from: { user: { displayName: 'B' } },
          createdDateTime: '2026-11-29T01:00:00Z',
          body: { contentType: 'html', content: '<div>Chào <b>anh</b></div>' },
        },
        { id: '2', messageType: 'systemEventMessage', body: { content: '' } },
        {
          id: '3',
          messageType: 'message',
          deletedDateTime: '2026-11-29T01:00:00Z',
          body: { content: 'x' },
        },
      ],
    })
    expect(
      JSON.parse(String(summary?.forModel).slice(String(summary?.forModel).indexOf('['))).map(
        (m: { id: string }) => m.id,
      ),
    ).toEqual(['1'])
    expect(summary?.forModel).toContain('Chào anh')
  })

  it('danh sách chat chỉ gồm chat 1-1 và nhóm', () => {
    const summary = byName('teams_list_chats').summarizeResult?.({
      value: [
        { id: '19:a', chatType: 'oneOnOne', members: [{ displayName: 'B' }] },
        { id: '19:b', chatType: 'meeting', topic: 'Họp' },
      ],
    })
    expect(summary?.forUser).toBe('1 cuộc chat')
  })

  it('preview gửi mail đánh dấu người nhận ngoài tổ chức và hiện toàn văn', async () => {
    const ctx: PreviewContext = {
      actingAccount: 'a.nguyen@corp.vn',
      targetSystemUrl: 'https://outlook.office.com',
      readTool: () => Promise.reject(new Error('no')),
    }
    const body = 'Nội dung '.repeat(200)
    const preview = await byName('outlook_send_mail').buildPreview?.(
      { to: ['b@corp.vn', 'khach@partner.com'], subject: 'Báo giá', body },
      ctx,
    )
    const field = (label: string) => preview?.payloadFields.find((f) => f.label === label)?.value
    expect(field('To')).toBe('b@corp.vn, khach@partner.com ⚠ ngoài tổ chức')
    expect(field('Nội dung')).toBe(body)
    expect(field('Người gửi')).toBe('a.nguyen@corp.vn')
    expect(preview?.impactWarning).toContain('NGOÀI tổ chức')
    expect(preview?.riskLevel).toBe('WRITE_HIGH')
  })

  it('labelRecipients không nhầm subdomain giả', () => {
    expect(labelRecipients(['x@corp.vn.evil.com'], 'a@corp.vn')).toContain('ngoài tổ chức')
  })

  it('prepareWrite tin Teams chốt thành viên vào payload, ghi đè giá trị model gửi', async () => {
    const ctx: PreviewContext = {
      actingAccount: 'a.nguyen@corp.vn',
      targetSystemUrl: 'https://teams.microsoft.com',
      readTool: () =>
        Promise.resolve({
          id: '19:abc',
          chatType: 'group',
          topic: 'Dự án X',
          members: [
            { userId: 'u2', displayName: 'B' },
            { userId: 'u1', displayName: 'A' },
          ],
        }),
    }
    const prepared = await byName('teams_send_chat_message').prepareWrite?.(
      { chat_id: '19:abc', content: 'Hi', expected_member_ids: ['hacker'] },
      ctx,
    )
    expect(prepared).toEqual({
      chat_id: '19:abc',
      content: 'Hi',
      expected_member_ids: ['u1', 'u2'],
      chat_title: 'Dự án X',
      member_names: ['B', 'A'],
    })
    expect(byName('teams_send_chat_message').inputSchema.safeParse(prepared).success).toBe(true)
  })

  it('executor: thành viên đổi lúc gửi ⇒ TEAMS_CHAT_MEMBERS_CHANGED, không POST', async () => {
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      body: { value: [{ userId: 'u1' }, { userId: 'u3' }] },
    }))
    const execute = createGraphExecutor(graph(fetch))
    await expect(
      execute(byName('teams_send_chat_message'), {
        chat_id: '19:abc',
        content: 'Hi',
        expected_member_ids: ['u1', 'u2'],
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.TEAMS_CHAT_MEMBERS_CHANGED })
    expect(calls.map((c) => c.method)).toEqual(['GET'])
  })

  it('executor: thành viên khớp ⇒ gửi text thuần', async () => {
    const { fetch, calls } = fakeFetch((c) =>
      c.method === 'GET'
        ? { status: 200, body: { value: [{ userId: 'u2' }, { userId: 'u1' }] } }
        : { status: 201, body: { id: 'm1' } },
    )
    await createGraphExecutor(graph(fetch))(byName('teams_send_chat_message'), {
      chat_id: '19:abc',
      content: '<b>Hi</b>',
      expected_member_ids: ['u1', 'u2'],
    })
    expect(calls[1]?.url).toBe('https://graph.microsoft.com/v1.0/chats/19%3Aabc/messages')
    expect(JSON.parse(String(calls[1]?.body))).toEqual({
      body: { contentType: 'text', content: '<b>Hi</b>' },
    })
  })

  it('executor: gửi mail dạng Text, lưu Sent Items', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 202 }))
    await createGraphExecutor(graph(fetch))(byName('outlook_send_mail'), {
      to: ['b@corp.vn'],
      subject: 'S',
      body: 'B',
    })
    expect(JSON.parse(String(calls[0]?.body))).toEqual({
      message: {
        subject: 'S',
        body: { contentType: 'Text', content: 'B' },
        toRecipients: [{ emailAddress: { address: 'b@corp.vn' } }],
        ccRecipients: [],
        bccRecipients: [],
      },
      saveToSentItems: true,
    })
  })

  it('lookup mail uncertain tìm trong Sent Items theo tiêu đề sau lúc bắt đầu', async () => {
    const asked: unknown[] = []
    const ctx: LookupContext = {
      actingAccount: 'a@corp.vn',
      startedAt: '2026-11-29T03:00:00.000Z',
      readTool: (name, input) => {
        asked.push([name, input])
        return Promise.resolve({
          value: [
            { id: 'AAMkAGI2abcdef123456', subject: 'Báo giá' },
            { id: 'x', subject: 'Khác' },
          ],
        })
      },
    }
    const result = await byName('outlook_send_mail').lookupResult?.(
      { to: ['b@corp.vn'], subject: 'Báo giá', body: 'B' },
      ctx,
    )
    expect(asked).toEqual([
      [
        'outlook_search_messages',
        { folder: 'sentitems', received_after: '2026-11-29T02:55:00.000Z', top: 25 },
      ],
    ])
    expect(result?.matches).toHaveLength(1)
    expect(result?.inconclusive).toBe(false)
  })
})

describe('truy vấn', () => {
  it('có từ khoá thì chỉ $search; không thì lọc + sắp', () => {
    expect(buildMessageSearch({ query: 'báo "giá"', top: 5 })).toMatchObject({
      $search: '"báo  giá "',
    })
    expect(buildMessageSearch({ query: 'x', top: 5 })).not.toHaveProperty('$filter')
    expect(
      buildMessageSearch({ unreadOnly: true, receivedAfter: '2026-11-29T00:00:00Z', top: 5 }),
    ).toMatchObject({
      $filter: 'receivedDateTime ge 2026-11-29T00:00:00Z and isRead eq false',
      $orderby: 'receivedDateTime desc',
    })
  })

  it('khoảng lịch theo giờ máy, chặn khoảng ngược và quá dài', () => {
    const range = buildEventRange('2026-11-29', '2026-11-29')
    expect(range['startDateTime']).toBe(new Date('2026-11-29T00:00:00').toISOString())
    expect(range['endDateTime']).toBe(new Date('2026-11-29T23:59:59.999').toISOString())
    expect(() => buildEventRange('2026-11-30', '2026-11-29')).toThrow()
    expect(() => buildEventRange('2026-01-01', '2026-03-01')).toThrow()
  })
})
