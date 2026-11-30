import { afterEach, describe, expect, it } from 'vitest'
import type { ChatRequest, ChatResult } from '@nexa/llm-client'
import { BaKnowledgeRepository, LearningRepository, ProfileRepository } from '@nexa/local-store'
import {
  DEFAULT_APP_SETTINGS,
  ERROR_CODES,
  type AppSettings,
  type LlmProvider,
} from '@nexa/shared-types'
import type { ExtractionLlm } from './ba-extraction.js'
import { LearningService, MAX_LEARNING_ATTEMPTS } from './learning-service.js'
import type { WikiReadCall } from './learning-wiki.js'
import { makeTempStore, type TempStore } from '../../../../tests/support/factories.js'

let ctx: TempStore | null = null
afterEach(() => {
  ctx?.cleanup()
  ctx = null
})

class FakeLlm implements ExtractionLlm {
  readonly requests: ChatRequest[] = []
  constructor(private readonly replies: string[]) {}
  async complete(request: ChatRequest): Promise<ChatResult> {
    this.requests.push(request)
    const reply = this.replies[Math.min(this.requests.length - 1, this.replies.length - 1)] ?? ''
    return { text: reply, toolCalls: [], finishReason: 'stop' }
  }
}

/** Thẻ mới đến hạn theo đồng hồ thật của store, nên phiên ôn cũng dùng giờ thật. */
const NOW = new Date()

function setup(
  opts: {
    replies?: string[]
    provider?: LlmProvider
    enabled?: boolean
    settings?: Partial<AppSettings['features']>
    readWiki?: (call: WikiReadCall) => Promise<string>
  } = {},
) {
  ctx = makeTempStore()
  const llm = new FakeLlm(opts.replies ?? [])
  const built: LlmProvider[] = []
  const wikiCalls: WikiReadCall[] = []
  const repository = new LearningRepository(ctx.store)
  const baKnowledge = new BaKnowledgeRepository(ctx.store)
  const settings: AppSettings = {
    ...DEFAULT_APP_SETTINGS,
    features: { ...DEFAULT_APP_SETTINGS.features, ...opts.settings },
  }
  let enabled = opts.enabled ?? true
  const service = new LearningService({
    profileId: ctx.profileId,
    repository,
    baKnowledge,
    enabled: () => enabled,
    settings: () => settings,
    wikiHosts: () => ({ confluence: 'https://wiki.example.vn', xwiki: null }),
    readWiki: async (call) => {
      wikiCalls.push(call)
      return opts.readWiki?.(call) ?? 'Nội dung trang wiki'
    },
    model: {
      resolveModel: () => ({ modelId: 'model-a', provider: opts.provider ?? 'litellm' }),
      buildLlmClient: (provider) => {
        built.push(provider)
        return llm
      },
    },
    logger: ctx.store.log,
    now: () => NOW,
    timeZoneOffsetMinutes: () => 420,
  })
  return {
    ctx,
    service,
    llm,
    built,
    wikiCalls,
    repository,
    baKnowledge,
    disable: () => (enabled = false),
  }
}

const output = (sourceRefs: string[] = []) =>
  JSON.stringify({
    lessons: [{ title: 'Bài 1', body: 'Thân bài', keyPoints: ['Ý'], sourceRefs }],
    cards: [{ lessonIndex: 0, question: 'Hỏi?', answer: 'Đáp.' }],
  })

describe('LearningService', () => {
  it('cờ tắt ⇒ mọi thao tác bị từ chối, dueCount = 0', () => {
    const { service } = setup({ enabled: false })
    expect(() => service.list(false)).toThrow()
    expect(service.dueCount()).toBe(0)
  })

  it('không truy cập lộ trình của profile khác', () => {
    const { ctx, service, repository } = setup()
    const other = new ProfileRepository(ctx.store).ensure('other:account', 'Khác')
    const foreign = repository.createPath(other.id, { title: 'Không phải của tôi', goal: '' })
    let caught: unknown
    try {
      service.get(foreign.id)
    } catch (error) {
      caught = error
    }
    expect(caught).toMatchObject({ safeDetail: 'learning path not found' })
    expect(() => service.delete(foreign.id)).toThrow()
  })

  it('soạn từ chủ đề: dùng được model ngoài, trả bản nháp, chưa ghi gì', async () => {
    const { service, built, repository } = setup({ replies: [output()], provider: 'openai' })
    const path = service.create('Event-driven', '')
    await service.addSource(path.id, { kind: 'topic', topic: 'Kiến trúc event-driven' })
    const draft = await service.generate(path.id)
    expect(built).toEqual(['openai'])
    expect(draft.lessons[0]?.unverified).toBe(true)
    expect(repository.listLessons(path.id)).toHaveLength(0)
  })

  it('nguồn wiki ⇒ internal_only, model ngoài bị chặn trước khi dựng client', async () => {
    const { service, built, wikiCalls } = setup({ replies: [output()], provider: 'openai' })
    const path = service.create('Quy trình', '')
    const added = await service.addSource(path.id, {
      kind: 'wiki_page',
      reference: 'https://wiki.example.vn/spaces/OPS/pages/123/Quy',
    })
    expect(added.ok).toBe(true)
    expect(wikiCalls).toEqual([{ tool: 'confluence_get_page', args: { page_id: '123' } }])
    await expect(service.generate(path.id)).rejects.toMatchObject({
      code: ERROR_CODES.EXTERNAL_MODEL_NOT_ALLOWED_FOR_DOCUMENTS,
    })
    expect(built).toEqual([])
  })

  it('bỏ nguồn wiki duy nhất không hạ nhãn', async () => {
    const { service } = setup()
    const path = service.create('Q', '')
    const added = await service.addSource(path.id, { kind: 'wiki_page', reference: '123' })
    if (!added.ok) throw new Error(added.reason)
    expect(service.removeSource(path.id, added.source.id).dataScope).toBe('internal_only')
  })

  it('URL wiki lạ hoặc trang không đọc được bị từ chối, không lưu nguồn', async () => {
    const { service, wikiCalls } = setup({
      readWiki: () => Promise.reject(new Error('404')),
    })
    const path = service.create('Q', '')
    expect(
      await service.addSource(path.id, {
        kind: 'wiki_page',
        reference: 'https://evil.example.com/pages/1',
      }),
    ).toEqual({ ok: false, reason: 'wiki_host_not_configured' })
    expect(wikiCalls).toHaveLength(0)
    expect(await service.addSource(path.id, { kind: 'wiki_page', reference: '5' })).toEqual({
      ok: false,
      reason: 'wiki_unreadable',
    })
    expect(service.get(path.id).sources).toHaveLength(0)
  })

  it('tri thức BA chỉ nhận mục confirmed', async () => {
    const { ctx, service, baKnowledge } = setup()
    const base = {
      profileId: ctx.profileId,
      title: 'Hạn mức',
      body: 'Hạn mức chuyển khoản',
      category: 'rule' as const,
      sourceKind: 'manual' as const,
      createdBy: 'user' as const,
    }
    const draft = baKnowledge.create(base)
    const confirmed = baKnowledge.create({ ...base, status: 'confirmed' })
    const path = service.create('BA', '')
    expect(
      await service.addSource(path.id, { kind: 'ba_knowledge', knowledgeId: draft.id }),
    ).toEqual({
      ok: false,
      reason: 'ba_not_confirmed',
    })
    const ok = await service.addSource(path.id, { kind: 'ba_knowledge', knowledgeId: confirmed.id })
    expect(ok.ok).toBe(true)
    expect(service.get(path.id).dataScope).toBe('internal_only')
  })

  it('tài liệu đi qua cổng tài liệu: model ngoài chưa allowlist bị chặn', async () => {
    const { service, built } = setup({ replies: [output()], provider: 'openai' })
    const path = service.create('Doc', '')
    await service.addSource(path.id, { kind: 'document', label: 'Quy trình.docx', text: 'Bước 1' })
    await expect(service.generate(path.id)).rejects.toMatchObject({
      code: ERROR_CODES.EXTERNAL_MODEL_NOT_ALLOWED_FOR_DOCUMENTS,
    })
    expect(built).toEqual([])
  })

  it('storeExtractedText tắt ⇒ text tài liệu chỉ ở RAM, DB chỉ có số đo', async () => {
    const { service, repository } = setup({
      replies: [output()],
      settings: { storeExtractedText: false },
    })
    const path = service.create('Doc', '')
    const added = await service.addSource(path.id, {
      kind: 'document',
      label: 'a.txt',
      text: 'Bí mật',
    })
    if (!added.ok) throw new Error(added.reason)
    expect(repository.getSource(added.source.id)?.content).toBe('')
    expect(added.source).toMatchObject({ charCount: 6, available: true })
    await expect(service.generate(path.id)).resolves.toBeDefined()
  })

  it('id nguồn bịa ⇒ thử lại; hết 3 lần thì báo lỗi, không lưu gì', async () => {
    const { service, llm, repository } = setup({ replies: [output(['bia'])] })
    const path = service.create('Doc', '')
    await service.addSource(path.id, { kind: 'document', label: 'a.txt', text: 'Nội dung' })
    await expect(service.generate(path.id)).rejects.toThrow()
    expect(llm.requests).toHaveLength(MAX_LEARNING_ATTEMPTS)
    expect(llm.requests[1]?.messages.at(-1)?.content).toContain('sourceRefs')
    expect(repository.listLessons(path.id)).toHaveLength(0)
  })

  it('bài trích nguồn hợp lệ không bị gắn nhãn chưa đối chiếu', async () => {
    const { service } = setup({ replies: [] })
    const path = service.create('Doc', '')
    const added = await service.addSource(path.id, {
      kind: 'document',
      label: 'a',
      text: 'Nội dung',
    })
    if (!added.ok) throw new Error(added.reason)
    const saved = service.saveDraft(
      path.id,
      [
        { title: 'A', body: 'B', keyPoints: [], sourceIds: [added.source.id, 'không-có'] },
        { title: 'C', body: 'D', keyPoints: [], sourceIds: [] },
      ],
      [{ lessonIndex: 0, question: 'Q', answer: 'A' }],
    )
    expect(saved.lessons.map((l) => [l.sourceIds, l.unverified])).toEqual([
      [[added.source.id], false],
      [[], true],
    ])
    expect(saved.progress).toMatchObject({ lessonsTotal: 2, cardsDue: 1, cardsTotal: 1 })
  })

  it('đánh dấu đã học, chấm thẻ và đếm đến hạn', () => {
    const { service } = setup()
    const path = service.create('P', '')
    const saved = service.saveDraft(
      path.id,
      [{ title: 'A', body: 'B', keyPoints: [], sourceIds: [] }],
      [{ lessonIndex: 0, question: 'Q', answer: 'A' }],
    )
    const lessonId = saved.lessons[0]?.id ?? ''
    expect(service.completeLesson(lessonId, true).progress.lessonsDone).toBe(1)
    expect(service.dueCount()).toBe(1)
    const cardId = service.dueCards()[0]?.card.id ?? ''
    expect(service.review(cardId, 'good').intervalDays).toBe(1)
    expect(service.dueCount()).toBe(0)
    expect(service.review(cardId, 'again').lapses).toBe(1)
    expect(service.dueCards(path.id)).toHaveLength(1)
  })
})
