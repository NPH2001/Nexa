import { NexaError, type StartupFeedError, type StartupFeedErrorCode } from '@nexa/shared-types'
import { validateBaseUrl, type UrlPolicy } from '@nexa/security'
import { FeedParseError, parseFeed, type FeedEntry } from '@nexa/startup-tasks'

/**
 * Tải feed RSS/Atom cho công việc tự động (openspec `add-startup-tasks`, D4).
 *
 * Mỗi feed độc lập: lỗi thành `StartupFeedError`, không bao giờ ném ra ngoài, để một feed hỏng
 * không kéo cả công việc theo.
 */

export const FEED_TIMEOUT_MS = 15_000
export const FEED_MAX_BYTES = 2 * 1024 * 1024
const MAX_REDIRECTS = 3

/**
 * Bề mặt `fetch` cần cho feed. Khác `FetchLike` của client công việc ở chỗ cần `body` dạng
 * stream: trần dung lượng phải cắt được GIỮA chừng, không phải sau khi đã đọc hết vào RAM.
 * `mainProcessFetch` (main-fetch.ts) trả `Response` chuẩn nên thoả kiểu này.
 */
export type FeedFetch = (
  url: string,
  init: {
    readonly method: 'GET'
    readonly headers: Record<string, string>
    readonly redirect: 'manual'
    readonly signal: AbortSignal
  },
) => Promise<{
  readonly status: number
  readonly headers: { get(name: string): string | null }
  readonly body: ReadableStream<Uint8Array> | null
}>

export type FeedResult =
  | { readonly ok: true; readonly entries: readonly FeedEntry[] }
  | { readonly ok: false; readonly error: StartupFeedError }

class FeedFetchError extends Error {
  constructor(
    readonly code: StartupFeedErrorCode,
    readonly httpStatus: number | null = null,
  ) {
    super(code)
  }
}

/**
 * `validateBaseUrl` cấm query vì nó dành cho base URL của kết nối; feed thì hay có query
 * (`?format=rss`). Kiểm phần origin + path bằng đúng cổng đó, rồi gắn lại query. Fragment bỏ đi
 * vì không bao giờ được gửi lên máy chủ.
 */
export function validateFeedUrl(input: string, policy: UrlPolicy): string {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    // Để `validateBaseUrl` sinh đúng mã lỗi INVALID_URL.
    return validateBaseUrl(input, policy)
  }
  // Chỉ xoá query/fragment trên bản sao: username/password phải còn để validator chặn được.
  const bare = new URL(url)
  bare.search = ''
  bare.hash = ''
  const base = validateBaseUrl(bare.toString(), policy)
  // Giữ `/` cuối nếu có: với feed, `/feed/` và `/feed` có thể là hai tài nguyên khác nhau.
  const path = url.pathname.endsWith('/') && url.pathname !== '/' ? '/' : ''
  return `${base}${path}${url.search}`
}

/** Chỉ hostname — URL đầy đủ có thể mang token trong query. */
export function feedHost(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return 'unknown'
  }
}

export async function fetchFeed(
  url: string,
  deps: { readonly fetch: FeedFetch; readonly policy: UrlPolicy; readonly timeoutMs?: number },
): Promise<FeedResult> {
  const host = feedHost(url)
  const signal = AbortSignal.timeout(deps.timeoutMs ?? FEED_TIMEOUT_MS)
  try {
    const xml = await download(url, deps, signal)
    return { ok: true, entries: parseFeed(xml) }
  } catch (error) {
    return { ok: false, error: { host, ...classify(error, signal) } }
  }
}

async function download(
  initialUrl: string,
  deps: { readonly fetch: FeedFetch; readonly policy: UrlPolicy },
  signal: AbortSignal,
): Promise<string> {
  let url = validateFeedUrl(initialUrl, deps.policy)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await deps.fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.1',
      },
      // Redirect tự theo thì đích cuối thoát khỏi allowlist; tự theo bằng tay để kiểm từng chặng.
      redirect: 'manual',
      signal,
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (location === null) throw new FeedFetchError('http_error', response.status)
      await response.body?.cancel()
      url = validateFeedUrl(new URL(location, url).toString(), deps.policy)
      continue
    }
    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel()
      throw new FeedFetchError('http_error', response.status)
    }
    const declared = Number(response.headers.get('content-length') ?? '0')
    if (declared > FEED_MAX_BYTES) {
      await response.body?.cancel()
      throw new FeedFetchError('too_large')
    }
    return readCapped(response.body)
  }
  throw new FeedFetchError('http_error')
}

async function readCapped(body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (body === null) return ''
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > FEED_MAX_BYTES) {
      await reader.cancel()
      throw new FeedFetchError('too_large')
    }
    chunks.push(value)
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks))
}

function classify(
  error: unknown,
  signal: AbortSignal,
): { code: StartupFeedErrorCode; httpStatus: number | null } {
  if (error instanceof FeedFetchError) return { code: error.code, httpStatus: error.httpStatus }
  if (error instanceof FeedParseError) return { code: 'invalid_feed', httpStatus: null }
  if (error instanceof NexaError) return { code: 'blocked_url', httpStatus: null }
  if (signal.aborted) return { code: 'timeout', httpStatus: null }
  return { code: 'network', httpStatus: null }
}
