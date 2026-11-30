import {
  ERROR_CODES,
  NexaError,
  type AppSettings,
  type LearningAddSourceResult,
  type LearningCard,
  type LearningDraft,
  type LearningDueCard,
  type LearningGrade,
  type LearningPathDetail,
  type LearningPathSummary,
  type LearningSourceView,
} from '@nexa/shared-types'
import type { Logger } from '@nexa/observability'
import { newRequestId } from '@nexa/observability'
import type {
  BaKnowledgeRepository,
  LearningPathRecord,
  LearningRepository,
  LearningSourceRecord,
  NewLearningCard,
  NewLearningLesson,
} from '@nexa/local-store'
import { assertModelMayReceiveDocuments } from '@nexa/agent-runtime'
import {
  buildLearningMessages,
  computeProgress,
  dueCutoff,
  learningDataScope,
  learningGenerationPolicy,
  parseLearningOutput,
  referenceableSourceIds,
  scheduleReview,
  toDraft,
  truncateSource,
} from '@nexa/learning'
import type { ExtractionLlm } from './ba-extraction.js'
import { openOneShotModel, stripJsonFence, type OneShotModelDeps } from './one-shot-model.js'
import { parseWikiReference, type WikiHosts, type WikiReadCall } from './learning-wiki.js'

export const MAX_LEARNING_ATTEMPTS = 3

export interface LearningServiceDeps {
  readonly profileId: string
  readonly repository: LearningRepository
  readonly baKnowledge: Pick<BaKnowledgeRepository, 'get'>
  /** `features.learningSpace` — đọc mỗi lần để IT/người dùng tắt là có hiệu lực ngay. */
  readonly enabled: () => boolean
  readonly settings: () => AppSettings
  readonly wikiHosts: () => WikiHosts
  /** Gọi đúng một tool đọc; trả text thô của trang. Ném khi không đọc được. */
  readonly readWiki: (call: WikiReadCall) => Promise<string>
  readonly model: OneShotModelDeps<ExtractionLlm>
  readonly logger: Logger
  readonly now?: () => Date
  readonly timeZoneOffsetMinutes?: () => number
}

export type LearningSourceInput =
  | { readonly kind: 'document'; readonly label: string; readonly text: string }
  | { readonly kind: 'wiki_page'; readonly reference: string }
  | { readonly kind: 'ba_knowledge'; readonly knowledgeId: string }
  | { readonly kind: 'topic'; readonly topic: string }

/**
 * Không gian Tự học ở main (openspec `add-learning-space`).
 *
 * Profile do main giữ, renderer không chọn. Mọi id renderer gửi xuống được kiểm là thuộc profile
 * hiện tại; id của profile khác bị từ chối y như id không tồn tại.
 */
export class LearningService {
  /**
   * Text tài liệu khi `storeExtractedText` tắt: chỉ sống trong RAM của phiên này (§8.1). Thoát app
   * là mất, và nguồn hiện "chọn lại file".
   */
  private readonly sessionText = new Map<string, string>()

  constructor(private readonly deps: LearningServiceDeps) {}

  // ── Lộ trình ─────────────────────────────────────────────────────────

  list(includeArchived: boolean): LearningPathSummary[] {
    this.requireEnabled()
    const cutoff = this.cutoff()
    return this.deps.repository
      .listPaths(this.deps.profileId, { includeArchived })
      .map((path) => this.summary(path, cutoff))
  }

  get(id: string): LearningPathDetail {
    this.requireEnabled()
    const path = this.requirePath(id)
    const cutoff = this.cutoff()
    return {
      ...this.summary(path, cutoff),
      sources: this.deps.repository.listSources(id).map((source) => this.sourceView(source)),
      lessons: this.deps.repository.listLessons(id),
      cards: this.deps.repository.listCards(id),
    }
  }

  create(title: string, goal: string): LearningPathDetail {
    this.requireEnabled()
    return this.get(this.deps.repository.createPath(this.deps.profileId, { title, goal }).id)
  }

  update(id: string, patch: { title?: string; goal?: string }): LearningPathDetail {
    this.requireEnabled()
    this.requirePath(id)
    this.deps.repository.updatePath(id, patch)
    return this.get(id)
  }

  setArchived(id: string, archived: boolean): LearningPathDetail {
    this.requireEnabled()
    this.requirePath(id)
    this.deps.repository.setArchived(id, archived)
    return this.get(id)
  }

  delete(id: string): void {
    this.requireEnabled()
    this.requirePath(id)
    for (const source of this.deps.repository.listSources(id)) this.sessionText.delete(source.id)
    this.deps.repository.deletePath(id)
  }

  // ── Nguồn ────────────────────────────────────────────────────────────

  async addSource(pathId: string, input: LearningSourceInput): Promise<LearningAddSourceResult> {
    this.requireEnabled()
    this.requirePath(pathId)
    const loaded = await this.loadSource(input)
    if (!loaded.ok) return loaded

    const { content, truncated } = truncateSource(loaded.text)
    if (content.trim() === '') return { ok: false, reason: 'empty' }

    const keepText = input.kind !== 'document' || this.deps.settings().features.storeExtractedText
    const record = this.deps.repository.addSource(pathId, {
      kind: input.kind,
      label: loaded.label,
      content: keepText ? content : '',
      charCount: content.length,
      ref: loaded.ref,
      truncated,
    })
    if (!keepText) this.sessionText.set(record.id, content)
    if (learningDataScope([input.kind]) === 'internal_only') {
      this.deps.repository.markInternalOnly(pathId)
    }
    return { ok: true, source: this.sourceView(record) }
  }

  /** Bỏ nguồn KHÔNG hạ nhãn `internal_only` của lộ trình. */
  removeSource(pathId: string, sourceId: string): LearningPathDetail {
    this.requireEnabled()
    this.requirePath(pathId)
    const source = this.deps.repository.getSource(sourceId)
    if (source?.pathId !== pathId) throw notFound('learning source not found')
    this.deps.repository.removeSource(sourceId)
    this.sessionText.delete(sourceId)
    return this.get(pathId)
  }

  // ── Soạn bài ─────────────────────────────────────────────────────────

  /**
   * Soạn bản nháp bằng một lần gọi model (D4). KHÔNG ghi gì vào DB. Cổng dữ liệu chạy TRƯỚC khi
   * dựng client, nên provider không được phép không nhận được dù chỉ một request.
   */
  async generate(pathId: string): Promise<LearningDraft> {
    this.requireEnabled()
    const path = this.requirePath(pathId)
    const records = this.deps.repository.listSources(pathId)
    if (records.length === 0) {
      throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
        safeDetail: 'learning path has no sources',
      })
    }
    const sources = records.map((record) => ({
      id: record.id,
      kind: record.kind,
      label: record.label,
      content: record.content !== '' ? record.content : (this.sessionText.get(record.id) ?? ''),
    }))
    if (sources.some((source) => source.content === '')) {
      throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
        safeDetail: 'a document source must be picked again before generating',
      })
    }

    const policy = learningGenerationPolicy(
      path.dataScope,
      records.map((record) => record.kind),
    )
    if (policy.needsDocumentGate) {
      const config = this.deps.model.resolveModel()
      assertModelMayReceiveDocuments(config.provider, config.modelId, this.deps.settings())
    }
    const { modelId, llm } = openOneShotModel(
      this.deps.model,
      policy.oneShotScope,
      this.deps.settings().llmTimeoutMs,
    )

    const allowedRefs = referenceableSourceIds(sources)
    const input = { title: path.title, goal: path.goal, sources }
    let lastIssue = ''
    for (let attempt = 1; attempt <= MAX_LEARNING_ATTEMPTS; attempt += 1) {
      const result = await llm.complete(
        { model: modelId, messages: buildLearningMessages(input, lastIssue), temperature: 0.2 },
        { requestId: newRequestId() },
      )
      const outcome = parseJson(result.text, allowedRefs)
      if (outcome.ok) {
        const draft = toDraft(outcome.output)
        this.deps.logger.info('learning-draft-generated', {
          pathId,
          attempt,
          lessonCount: draft.lessons.length,
          cardCount: draft.cards.length,
        })
        return {
          ...draft,
          truncatedSources: records.filter((record) => record.truncated).map((r) => r.label),
        }
      }
      lastIssue = outcome.issue
      // Chỉ đường dẫn trường sai; không log nội dung model trả về.
      this.deps.logger.warn('learning-draft-invalid-output', { pathId, attempt, issue: lastIssue })
    }
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
      safeDetail: `learning output failed schema validation after ${String(MAX_LEARNING_ATTEMPTS)} attempts`,
    })
  }

  /**
   * Lưu bản nháp người dùng đã duyệt, thay toàn bộ bài và thẻ cũ. Id nguồn được lọc lại theo
   * nguồn hiện có: renderer không gắn được bài vào nguồn của lộ trình khác.
   */
  saveDraft(
    pathId: string,
    lessons: readonly Omit<NewLearningLesson, 'unverified'>[],
    cards: readonly NewLearningCard[],
  ): LearningPathDetail {
    this.requireEnabled()
    this.requirePath(pathId)
    const known = new Set(
      this.deps.repository
        .listSources(pathId)
        .filter((source) => source.kind !== 'topic')
        .map((source) => source.id),
    )
    const cleaned = lessons.map((lesson) => {
      const sourceIds = [...new Set(lesson.sourceIds.filter((id) => known.has(id)))]
      return { ...lesson, sourceIds, unverified: sourceIds.length === 0 }
    })
    this.deps.repository.replaceContent(pathId, cleaned, cards)
    return this.get(pathId)
  }

  // ── Học và ôn ────────────────────────────────────────────────────────

  completeLesson(lessonId: string, completed: boolean): LearningPathDetail {
    this.requireEnabled()
    const lesson = this.deps.repository.getLesson(lessonId)
    if (lesson === null) throw notFound('learning lesson not found')
    this.requirePath(lesson.pathId)
    this.deps.repository.setLessonCompleted(lessonId, completed)
    return this.get(lesson.pathId)
  }

  review(cardId: string, grade: LearningGrade): LearningCard {
    this.requireEnabled()
    const card = this.requireCard(cardId)
    const next = scheduleReview(card, grade, this.now(), this.offsetMinutes())
    return this.deps.repository.updateCardSchedule(cardId, next)
  }

  updateCard(
    cardId: string,
    patch: { question?: string; answer?: string; suspended?: boolean },
  ): LearningCard {
    this.requireEnabled()
    this.requireCard(cardId)
    return this.deps.repository.updateCard(cardId, patch)
  }

  dueCards(pathId?: string): LearningDueCard[] {
    this.requireEnabled()
    if (pathId !== undefined) this.requirePath(pathId)
    return this.deps.repository
      .listDueCards(this.deps.profileId, this.cutoff(), pathId)
      .map(({ pathTitle, ...card }) => ({ card, pathTitle }))
  }

  /** Cho dòng "Ôn tập hôm nay": chỉ số đếm. Cờ tắt ⇒ 0, không ném — Hôm nay không vỡ vì cờ. */
  dueCount(): number {
    if (!this.deps.enabled()) return 0
    return this.deps.repository.countDueCards(this.deps.profileId, this.cutoff())
  }

  // ── Nội bộ ───────────────────────────────────────────────────────────

  private async loadSource(
    input: LearningSourceInput,
  ): Promise<
    | { ok: true; text: string; label: string; ref: string }
    | Extract<LearningAddSourceResult, { ok: false }>
  > {
    switch (input.kind) {
      case 'document':
        return { ok: true, text: input.text, label: input.label, ref: '' }
      case 'topic':
        return { ok: true, text: input.topic, label: input.topic, ref: '' }
      case 'ba_knowledge': {
        const item = this.deps.baKnowledge.get(input.knowledgeId)
        if (item?.profileId !== this.deps.profileId || item.status !== 'confirmed') {
          return { ok: false, reason: 'ba_not_confirmed' }
        }
        return { ok: true, text: `${item.title}\n\n${item.body}`, label: item.title, ref: item.id }
      }
      case 'wiki_page': {
        const parsed = parseWikiReference(input.reference, this.deps.wikiHosts())
        if (!parsed.ok) return parsed
        try {
          const text = await this.deps.readWiki(parsed.call)
          return { ok: true, text, label: parsed.label, ref: input.reference.trim() }
        } catch (error) {
          this.deps.logger.warn('learning-wiki-unreadable', {
            tool: parsed.call.tool,
            code: NexaError.is(error) ? error.code : 'unknown',
          })
          return { ok: false, reason: 'wiki_unreadable' }
        }
      }
    }
  }

  private summary(path: LearningPathRecord, cutoff: string): LearningPathSummary {
    return {
      id: path.id,
      title: path.title,
      goal: path.goal,
      dataScope: path.dataScope,
      archived: path.archived,
      progress: computeProgress(
        this.deps.repository.listLessons(path.id),
        this.deps.repository.listCards(path.id),
        cutoff,
      ),
      createdAt: path.createdAt,
      updatedAt: path.updatedAt,
    }
  }

  private sourceView(record: LearningSourceRecord): LearningSourceView {
    return {
      id: record.id,
      kind: record.kind,
      label: record.label,
      charCount: record.charCount,
      truncated: record.truncated,
      available: record.available || this.sessionText.has(record.id),
      createdAt: record.createdAt,
    }
  }

  private requirePath(id: string): LearningPathRecord {
    const path = this.deps.repository.getPath(id)
    if (path?.profileId !== this.deps.profileId) throw notFound('learning path not found')
    return path
  }

  private requireCard(id: string): LearningCard {
    const card = this.deps.repository.getCard(id)
    if (card === null) throw notFound('learning card not found')
    this.requirePath(card.pathId)
    return card
  }

  private requireEnabled(): void {
    if (!this.deps.enabled()) {
      throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
        safeDetail: 'learning space is disabled (features.learningSpace)',
      })
    }
  }

  private cutoff(): string {
    return dueCutoff(this.now(), this.offsetMinutes())
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  private offsetMinutes(): number {
    if (this.deps.timeZoneOffsetMinutes !== undefined) return this.deps.timeZoneOffsetMinutes()
    return -this.now().getTimezoneOffset()
  }
}

function notFound(safeDetail: string): NexaError {
  return new NexaError(ERROR_CODES.VALIDATION_FAILED, { safeDetail })
}

function parseJson(raw: string, allowedRefs: readonly string[]) {
  let json: unknown
  try {
    json = JSON.parse(stripJsonFence(raw))
  } catch {
    return { ok: false as const, issue: 'không phải JSON hợp lệ' }
  }
  return parseLearningOutput(json, allowedRefs)
}
