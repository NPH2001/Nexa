import { describe, expect, it, vi } from 'vitest'
import { FEED_MAX_BYTES, fetchFeed, validateFeedUrl, type FeedFetch } from './startup-task-feeds.js'

const RSS = `<rss><channel><item><title>Bài A</title><link>https://a.example/1</link>
<pubDate>Sat, 28 Nov 2026 03:00:00 GMT</pubDate></item></channel></rss>`

function streamOf(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

function respond(status: number, body = '', headers: Record<string, string> = {}) {
  return {
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    body: streamOf(body),
  }
}

const policy = { allowedDomains: [] as string[] }

describe('validateFeedUrl', () => {
  it('giữ query và `/` cuối, bỏ fragment', () => {
    expect(validateFeedUrl(' https://A.example/feed/?format=rss#x ', policy)).toBe(
      'https://a.example/feed/?format=rss',
    )
  })

  it('từ chối http, credential nhúng và domain ngoài allowlist', () => {
    expect(() => validateFeedUrl('http://a.example/rss', policy)).toThrow()
    expect(() => validateFeedUrl('https://u:p@a.example/rss', policy)).toThrow()
    expect(() =>
      validateFeedUrl('https://evil.example/rss', { allowedDomains: ['*.corp.local'] }),
    ).toThrow()
  })
})

describe('fetchFeed', () => {
  it('tải và parse feed, gửi redirect manual', async () => {
    const fetch = vi.fn<FeedFetch>().mockResolvedValue(respond(200, RSS))
    const result = await fetchFeed('https://a.example/rss', { fetch, policy })
    expect(result).toMatchObject({ ok: true, entries: [{ title: 'Bài A' }] })
    expect(fetch.mock.calls[0]?.[1].redirect).toBe('manual')
  })

  it('theo redirect nhưng kiểm lại đích', async () => {
    const fetch = vi
      .fn<FeedFetch>()
      .mockResolvedValueOnce(respond(301, '', { location: '/moved' }))
      .mockResolvedValueOnce(respond(200, RSS))
    const result = await fetchFeed('https://a.example/rss', { fetch, policy })
    expect(result.ok).toBe(true)
    expect(fetch.mock.calls[1]?.[0]).toBe('https://a.example/moved')

    const toHttp = vi
      .fn<FeedFetch>()
      .mockResolvedValueOnce(respond(302, '', { location: 'http://a.example/plain' }))
    expect(await fetchFeed('https://a.example/rss', { fetch: toHttp, policy })).toEqual({
      ok: false,
      error: { host: 'a.example', code: 'blocked_url', httpStatus: null },
    })
    expect(toHttp).toHaveBeenCalledTimes(1)
  })

  it('URL bị chặn thì không gọi mạng', async () => {
    const fetch = vi.fn<FeedFetch>()
    const result = await fetchFeed('https://evil.example/rss', {
      fetch,
      policy: { allowedDomains: ['corp.local'] },
    })
    expect(result).toMatchObject({ ok: false, error: { code: 'blocked_url' } })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('ánh xạ lỗi HTTP, XML hỏng, mạng và quá dung lượng', async () => {
    const cases: [ReturnType<typeof respond> | Error, string, number | null][] = [
      [respond(503), 'http_error', 503],
      [respond(200, '<html>'), 'invalid_feed', null],
      [new TypeError('net::ERR_NAME_NOT_RESOLVED'), 'network', null],
      [respond(200, '', { 'content-length': String(FEED_MAX_BYTES + 1) }), 'too_large', null],
      [respond(200, 'x'.repeat(FEED_MAX_BYTES + 1)), 'too_large', null],
    ]
    for (const [outcome, code, httpStatus] of cases) {
      const fetch = vi.fn<FeedFetch>()
      if (outcome instanceof Error) fetch.mockRejectedValue(outcome)
      else fetch.mockResolvedValue(outcome)
      expect(await fetchFeed('https://a.example/rss?token=s3cret', { fetch, policy })).toEqual({
        ok: false,
        error: { host: 'a.example', code, httpStatus },
      })
    }
  })

  it('hết thời gian chờ thành timeout', async () => {
    const fetch: FeedFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason))
      })
    const result = await fetchFeed('https://a.example/rss', { fetch, policy, timeoutMs: 10 })
    expect(result).toMatchObject({ ok: false, error: { code: 'timeout' } })
  })
})
