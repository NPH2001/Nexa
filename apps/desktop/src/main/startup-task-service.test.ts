import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { Logger, MemorySink } from '@nexa/observability'
import { ConversationRepository, StartupTaskRepository } from '@nexa/local-store'
import type { ChatRequest, ChatResult, RequestContext } from '@nexa/llm-client'
import { makeTempStore, type TempStore } from '../../../../tests/support/factories.js'
import type { FeedFetch } from './startup-task-feeds.js'
import { StartupTaskService } from './startup-task-service.js'

type CompleteMock = Mock<(request: ChatRequest, ctx: RequestContext) => Promise<ChatResult>>

const VN = 420
/** 08:30 ngày 29/11 giờ VN — "hôm qua" là 28/11. */
const MORNING = new Date('2026-11-29T01:30:00Z')

function rss(...items: { title: string; link: string; at: string }[]): string {
  const body = items
    .map(
      (i) =>
        `<item><title>${i.title}</title><link>${i.link}</link><pubDate>${new Date(i.at).toUTCString()}</pubDate></item>`,
    )
    .join('')
  return `<rss><channel>${body}</channel></rss>`
}

const FEED_A = rss(
  { title: 'Bài bí mật A1', link: 'https://a.example/1', at: '2026-11-28T03:00:00Z' },
  { title: 'Bài hôm nay', link: 'https://a.example/2', at: '2026-11-29T00:30:00Z' },
)

function response(status: number, body: string) {
  return {
    status,
    headers: { get: () => null },
    body: new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode(body))
        c.close()
      },
    }),
  }
}

let ctx: TempStore | null = null
afterEach(() => {
  ctx?.cleanup()
  ctx = null
})

function setup(over: { enabled?: boolean; feeds?: Record<string, string | number> } = {}) {
  ctx = makeTempStore()
  const store = ctx.store
  const sink = new MemorySink()
  const feeds = over.feeds ?? { 'https://a.example/rss': FEED_A }
  const fetch = vi.fn<FeedFetch>(async (url) => {
    const feed = feeds[url]
    if (feed === undefined) throw new TypeError('net error')
    return typeof feed === 'number' ? response(feed, '') : response(200, feed)
  })
  const complete: CompleteMock = vi
    .fn()
    .mockResolvedValue({ text: 'Tóm tắt bí mật', toolCalls: [], finishReason: 'stop' })
  let now = MORNING
  const onChanged = vi.fn()
  const repository = new StartupTaskRepository(store)
  const conversations = new ConversationRepository(store)
  let enabled = over.enabled ?? true
  const service = new StartupTaskService({
    profileId: ctx.profileId,
    repository,
    conversations,
    enabled: () => enabled,
    urlPolicy: () => ({ allowedDomains: [] }),
    fetch,
    summary: {
      resolveModel: () => ({ modelId: 'm', provider: 'litellm' }),
      buildLlmClient: () => ({ complete }),
      timeoutMs: () => 30_000,
      logger: new Logger({ sink, minLevel: 'debug' }),
    },
    logger: new Logger({ sink, minLevel: 'debug' }),
    onChanged,
    now: () => now,
    timeZoneOffsetMinutes: () => VN,
  })
  const create = (feedUrls = Object.keys(feeds)) => {
    const result = service.save({
      name: 'Tin AI',
      instructions: 'Chỉ tin AI',
      feedUrls,
      enabled: true,
    })
    if (!result.ok) throw new Error('save failed')
    return result.task
  }
  return {
    service,
    repository,
    conversations,
    fetch,
    complete,
    sink,
    onChanged,
    create,
    setNow: (d: Date) => (now = d),
    setEnabled: (v: boolean) => (enabled = v),
  }
}

describe('StartupTaskService — chạy lúc mở app', () => {
  it('lần mở đầu trong ngày chạy và lưu kết quả do code chọn', async () => {
    const t = setup()
    const task = t.create()
    await t.service.runDueTasks()

    const [view] = t.service.list()
    expect(view?.task.id).toBe(task.id)
    expect(view?.running).toBe(false)
    expect(view?.run).toMatchObject({
      status: 'ok',
      dataDate: '2026-11-28',
      summary: 'Tóm tắt bí mật',
      summaryStatus: 'ok',
      entries: [{ title: 'Bài bí mật A1', source: 'a.example' }],
      feedErrors: [],
    })
    expect(t.onChanged).toHaveBeenCalledTimes(2)
    expect(t.complete.mock.calls[0]?.[0].tools).toBeUndefined()
  })

  it('mở lại trong ngày không tải feed hay gọi model', async () => {
    const t = setup()
    t.create()
    await t.service.runDueTasks()
    t.setNow(new Date('2026-11-29T07:00:00Z')) // 14:00 cùng ngày
    await t.service.runDueTasks()
    expect(t.fetch).toHaveBeenCalledTimes(1)
    expect(t.complete).toHaveBeenCalledTimes(1)
  })

  it('sang ngày mới thì chạy lại; lượt trước hỏng hoàn toàn thì chạy lại trong ngày', async () => {
    const t = setup({ feeds: { 'https://a.example/rss': 503 } })
    t.create()
    await t.service.runDueTasks()
    expect(t.service.list()[0]?.run?.status).toBe('failed')
    await t.service.runDueTasks()
    expect(t.fetch).toHaveBeenCalledTimes(2)
  })

  it('bỏ qua công việc đang tắt và không làm gì khi cờ tắt', async () => {
    const t = setup()
    const task = t.create()
    t.service.setEnabled(task.id, false)
    await t.service.runDueTasks()
    expect(t.fetch).not.toHaveBeenCalled()

    t.service.setEnabled(task.id, true)
    t.setEnabled(false)
    await t.service.runDueTasks()
    expect(t.fetch).not.toHaveBeenCalled()
    expect(() => t.service.list()).toThrow()
  })

  it('một feed lỗi thì partial, mọi feed lỗi thì failed và không gọi model', async () => {
    const t = setup({
      feeds: { 'https://a.example/rss': FEED_A, 'https://b.example/rss': 504 },
    })
    t.create()
    await t.service.runDueTasks()
    expect(t.service.list()[0]?.run).toMatchObject({
      status: 'partial',
      feedErrors: [{ host: 'b.example', code: 'http_error', httpStatus: 504 }],
    })

    const t2 = setup({ feeds: { 'https://b.example/rss': 500 } })
    t2.create()
    await t2.service.runDueTasks()
    expect(t2.service.list()[0]?.run).toMatchObject({ status: 'failed', summaryStatus: 'skipped' })
    expect(t2.complete).not.toHaveBeenCalled()
  })

  it('không có bài hôm qua thì ok, danh sách rỗng và không gọi model', async () => {
    const t = setup({
      feeds: {
        'https://a.example/rss': rss({
          title: 'cũ',
          link: 'https://a.example/old',
          at: '2026-11-20T00:00:00Z',
        }),
      },
    })
    t.create()
    await t.service.runDueTasks()
    expect(t.service.list()[0]?.run).toMatchObject({
      status: 'ok',
      entries: [],
      summaryStatus: 'skipped',
    })
    expect(t.complete).not.toHaveBeenCalled()
  })

  it('log chỉ có số đếm, không URL, tiêu đề hay tóm tắt', async () => {
    const t = setup({ feeds: { 'https://a.example/rss?token=s3cret': FEED_A } })
    t.create()
    await t.service.runDueTasks()
    const log = t.sink.asText()
    expect(log).toContain('startup-task-run')
    for (const secret of ['s3cret', 'Bài bí mật A1', 'Tóm tắt bí mật', 'Chỉ tin AI']) {
      expect(log).not.toContain(secret)
    }
  })
})

describe('StartupTaskService — quản lý và hỏi tiếp', () => {
  it('chỉ rõ feed nào sai và không lưu gì', () => {
    const t = setup()
    const result = t.service.save({
      name: 'x',
      instructions: '',
      feedUrls: ['https://ok.example/rss', 'http://plain.example/rss'],
      enabled: true,
    })
    expect(result).toEqual({ ok: false, invalidFeeds: [{ index: 1, reason: 'invalid_url' }] })
    expect(t.service.list()).toEqual([])
  })

  it('từ chối công việc của profile khác như không tồn tại', () => {
    const t = setup()
    expect(() => t.service.delete('00000000-0000-4000-8000-000000000000')).toThrow()
  })

  it('chạy lại tường minh trong ngày và không chạy chồng', async () => {
    const t = setup()
    const task = t.create()
    await t.service.runDueTasks()
    const first = t.service.runNow(task.id)
    await expect(t.service.runNow(task.id)).rejects.toThrow()
    await first
    expect(t.fetch).toHaveBeenCalledTimes(2)
  })

  it('Hỏi tiếp tạo hội thoại mới có tóm tắt và danh sách bài; xoá công việc giữ hội thoại', async () => {
    const t = setup()
    const task = t.create()
    expect(() => t.service.followUp(task.id)).toThrow()
    await t.service.runDueTasks()

    const { conversationId } = t.service.followUp(task.id)
    const [message] = t.conversations.listMessages(conversationId, 10)
    expect(message?.role).toBe('assistant')
    expect(message?.content).toContain('Tóm tắt bí mật')
    expect(message?.content).toContain('[Bài bí mật A1](https://a.example/1)')

    t.service.delete(task.id)
    expect(t.conversations.listMessages(conversationId, 10)).toHaveLength(1)
  })
})

describe('StartupTaskService — link bài đã tải (F5)', () => {
  it('chỉ nhận đúng URL bài Nexa đã tải, và không gì khi tính năng tắt', async () => {
    const t = setup()
    t.create()
    await t.service.runDueTasks()
    const link = t.service.list()[0]?.run?.entries[0]?.link ?? ''

    expect(link).toMatch(/^https:\/\//)
    expect(t.service.isFetchedEntryLink(link)).toBe(true)
    expect(t.service.isFetchedEntryLink(`${link}?d=du-lieu`)).toBe(false)
    expect(t.service.isFetchedEntryLink('https://a.example/khac')).toBe(false)

    t.setEnabled(false)
    expect(t.service.isFetchedEntryLink(link)).toBe(false)
  })
})
