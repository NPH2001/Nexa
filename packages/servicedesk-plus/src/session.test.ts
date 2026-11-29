import { describe, expect, it } from 'vitest'
import { DEFAULT_APP_SETTINGS, ERROR_CODES, type McpStatusEvent } from '@nexa/shared-types'
import { testLogger } from '../../../tests/support/factories.js'
import type { FetchLike } from './client.js'
import { SdpSession } from './session.js'

const PAT = 'sdp-pat-session-0123456789abcdef'

function session(respond: (url: string) => { status: number; body: unknown }) {
  const { logger, sink } = testLogger()
  const statuses: McpStatusEvent[] = []
  const urls: string[] = []
  const fetch: FetchLike = (url) => {
    urls.push(url)
    const r = respond(url)
    return Promise.resolve({
      status: r.status,
      text: () => Promise.resolve(JSON.stringify(r.body)),
    })
  }
  const s = new SdpSession({
    baseUrl: 'https://sdp.example.test',
    loginName: 'tech.one',
    authToken: () => PAT,
    fetch,
    features: () => DEFAULT_APP_SETTINGS.features,
    logger,
    onStatus: (e) => statuses.push(e),
  })
  return { s, statuses, urls, sink }
}

const TECHS = { technicians: [{ id: '7', name: 'Nguyễn Văn A', login_name: 'tech.one' }] }

describe('SdpSession', () => {
  it('chưa connect thì không công bố tool và báo SDP_CONFIG_REQUIRED', () => {
    const { s } = session(() => ({ status: 200, body: TECHS }))
    expect(s.source.isReady).toBe(false)
    expect(s.source.availableTools()).toEqual([])
    expect(s.unavailableCode).toBe(ERROR_CODES.SDP_CONFIG_REQUIRED)
  })

  it('connect tra technician, mở tool và dùng tên technician làm tài khoản hành động', async () => {
    const { s, statuses } = session(() => ({ status: 200, body: TECHS }))
    await expect(s.connect()).resolves.toEqual({ id: '7', name: 'Nguyễn Văn A' })
    expect(s.source.isReady).toBe(true)
    expect(s.source.actingAccount('sdp')).toBe('Nguyễn Văn A')
    expect(s.source.availableTools().map((d) => d.name)).toContain('sdp_get_request')
    expect(statuses.map((e) => e.state)).toEqual(['starting', 'ready'])
    expect(statuses.every((e) => e.system === 'sdp')).toBe(true)
  })

  it('PAT sai: lỗi là SDP_AUTH_FAILED, source chưa sẵn sàng và trả đúng mã đó', async () => {
    const { s, statuses, sink } = session(() => ({ status: 401, body: {} }))
    await expect(s.connect()).rejects.toMatchObject({ code: ERROR_CODES.SDP_AUTH_FAILED })
    expect(s.source.isReady).toBe(false)
    expect(s.unavailableCode).toBe(ERROR_CODES.SDP_AUTH_FAILED)
    expect(statuses.at(-1)).toMatchObject({
      state: 'error',
      errorCode: ERROR_CODES.SDP_AUTH_FAILED,
    })
    expect(sink.asText()).not.toContain(PAT)
  })

  it('stop đóng tool lại', async () => {
    const { s } = session(() => ({ status: 200, body: TECHS }))
    await s.connect()
    await s.stop()
    expect(s.source.isReady).toBe(false)
  })
})
