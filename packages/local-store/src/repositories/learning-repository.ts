import { randomUUID } from 'node:crypto'
import {
  ERROR_CODES,
  LEARNING_LIMITS,
  NexaError,
  type LearningCard,
  type LearningCardSchedule,
  type LearningDataScope,
  type LearningLesson,
  type LearningSourceKind,
  type LearningSourceView,
} from '@nexa/shared-types'
import type { LocalStore } from '../store.js'

const CTX = {
  path: 'learning_paths.payload',
  source: 'learning_sources.payload',
  lesson: 'learning_lessons.payload',
  card: 'learning_cards.payload',
} as const

/** Lộ trình như main thấy. Tiến độ do `@nexa/learning` tính từ bài và thẻ, không lưu. */
export interface LearningPathRecord {
  readonly id: string
  readonly profileId: string
  readonly title: string
  readonly goal: string
  readonly dataScope: LearningDataScope
  readonly archived: boolean
  readonly createdAt: string
  readonly updatedAt: string
}

/** Nguồn kèm nội dung — chỉ dùng trong main; renderer nhận `LearningSourceView`. */
export interface LearningSourceRecord extends LearningSourceView {
  readonly pathId: string
  readonly content: string
  /** Tham chiếu gốc (URL wiki, id tri thức BA); rỗng với tài liệu và chủ đề. */
  readonly ref: string
}

export interface NewLearningSource {
  readonly kind: LearningSourceKind
  readonly label: string
  /** Rỗng khi là tài liệu mà `storeExtractedText` tắt — chỉ số đo được lưu. */
  readonly content: string
  readonly charCount: number
  readonly ref: string
  readonly truncated: boolean
}

export interface NewLearningLesson {
  readonly title: string
  readonly body: string
  readonly keyPoints: readonly string[]
  readonly sourceIds: readonly string[]
  readonly unverified: boolean
}

export interface NewLearningCard {
  readonly lessonIndex: number
  readonly question: string
  readonly answer: string
}

type PathPayload = { title: string; goal: string }
type SourcePayload = { label: string; content: string; ref: string }
type LessonPayload = { title: string; body: string; keyPoints: string[]; sourceIds: string[] }
type CardPayload = { question: string; answer: string }

/** Lịch ban đầu của thẻ mới: đến hạn ngay, chưa ôn lần nào. */
const INITIAL_EASE = 2.5

/**
 * Lộ trình học, nguồn, bài và thẻ ôn (openspec `add-learning-space`, D2).
 *
 * Mọi chữ do người dùng hay model viết nằm trong payload mã hoá; log chỉ có id và số đếm.
 * Repository không kiểm quyền sở hữu — đó là việc của service ở main, như các repository khác.
 */
export class LearningRepository {
  constructor(private readonly store: LocalStore) {}

  // ── Lộ trình ─────────────────────────────────────────────────────────

  listPaths(profileId: string, opts: { includeArchived?: boolean } = {}): LearningPathRecord[] {
    const where = opts.includeArchived === true ? '' : 'AND archived_at IS NULL'
    return this.store.handle
      .prepare(
        `SELECT * FROM learning_paths WHERE profile_id = ? ${where}
         ORDER BY updated_at DESC, rowid DESC`,
      )
      .all(profileId)
      .map((row) => this.mapPath(row))
  }

  getPath(id: string): LearningPathRecord | null {
    const row = this.store.handle.prepare('SELECT * FROM learning_paths WHERE id = ?').get(id)
    return row === undefined ? null : this.mapPath(row)
  }

  createPath(profileId: string, fields: PathPayload): LearningPathRecord {
    return this.store.transaction(() => {
      this.assertPathCapacity(profileId)
      const id = randomUUID()
      const now = this.store.nowIso()
      this.store.handle
        .prepare(
          `INSERT INTO learning_paths (id, profile_id, payload_ciphertext, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(id, profileId, this.encrypt(CTX.path, fields), now, now)
      this.store.log.info('learning-path-created', { pathId: id, profileId })
      return this.getPathOrThrow(id)
    })
  }

  updatePath(id: string, patch: Partial<PathPayload>): LearningPathRecord {
    const current = this.getPathOrThrow(id)
    const next: PathPayload = {
      title: patch.title ?? current.title,
      goal: patch.goal ?? current.goal,
    }
    this.store.handle
      .prepare('UPDATE learning_paths SET payload_ciphertext = ?, updated_at = ? WHERE id = ?')
      .run(this.encrypt(CTX.path, next), this.store.nowIso(), id)
    return this.getPathOrThrow(id)
  }

  setArchived(id: string, archived: boolean): LearningPathRecord {
    return this.store.transaction(() => {
      const current = this.getPathOrThrow(id)
      if (!archived && current.archived) this.assertPathCapacity(current.profileId)
      this.store.handle
        .prepare('UPDATE learning_paths SET archived_at = ?, updated_at = ? WHERE id = ?')
        .run(archived ? this.store.nowIso() : null, this.store.nowIso(), id)
      return this.getPathOrThrow(id)
    })
  }

  deletePath(id: string): void {
    const current = this.getPathOrThrow(id)
    this.store.handle.prepare('DELETE FROM learning_paths WHERE id = ?').run(id)
    this.store.log.info('learning-path-deleted', { pathId: id, profileId: current.profileId })
  }

  /** Một chiều: không có tham số nào đưa nhãn về `standard`. */
  markInternalOnly(id: string): void {
    this.store.handle
      .prepare(`UPDATE learning_paths SET data_scope = 'internal_only' WHERE id = ?`)
      .run(id)
  }

  // ── Nguồn ────────────────────────────────────────────────────────────

  listSources(pathId: string): LearningSourceRecord[] {
    return this.store.handle
      .prepare('SELECT * FROM learning_sources WHERE path_id = ? ORDER BY created_at, rowid')
      .all(pathId)
      .map((row) => this.mapSource(row))
  }

  getSource(id: string): LearningSourceRecord | null {
    const row = this.store.handle.prepare('SELECT * FROM learning_sources WHERE id = ?').get(id)
    return row === undefined ? null : this.mapSource(row)
  }

  addSource(pathId: string, source: NewLearningSource): LearningSourceRecord {
    return this.store.transaction(() => {
      this.getPathOrThrow(pathId)
      const count = this.count('SELECT COUNT(*) AS c FROM learning_sources WHERE path_id = ?', [
        pathId,
      ])
      if (count >= LEARNING_LIMITS.sourcesPerPath) {
        throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
          safeDetail: `at most ${String(LEARNING_LIMITS.sourcesPerPath)} sources per learning path`,
        })
      }
      const id = randomUUID()
      const now = this.store.nowIso()
      const payload: SourcePayload = {
        label: source.label,
        content: source.content,
        ref: source.ref,
      }
      this.store.handle
        .prepare(
          `INSERT INTO learning_sources
             (id, path_id, kind, char_count, truncated, payload_ciphertext, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          pathId,
          source.kind,
          source.charCount,
          source.truncated ? 1 : 0,
          this.encrypt(CTX.source, payload),
          now,
        )
      this.touch(pathId)
      this.store.log.info('learning-source-added', { pathId, sourceId: id, kind: source.kind })
      const created = this.getSource(id)
      if (created === null) throw new Error('learning source vanished after insert')
      return created
    })
  }

  removeSource(id: string): void {
    const source = this.getSource(id)
    if (source === null) return
    this.store.handle.prepare('DELETE FROM learning_sources WHERE id = ?').run(id)
    this.touch(source.pathId)
  }

  // ── Bài học và thẻ ───────────────────────────────────────────────────

  listLessons(pathId: string): LearningLesson[] {
    return this.store.handle
      .prepare('SELECT * FROM learning_lessons WHERE path_id = ? ORDER BY position, rowid')
      .all(pathId)
      .map((row) => this.mapLesson(row))
  }

  /** Trả kèm `pathId` để service kiểm quyền sở hữu qua lộ trình. */
  getLesson(id: string): (LearningLesson & { readonly pathId: string }) | null {
    const row = this.store.handle.prepare('SELECT * FROM learning_lessons WHERE id = ?').get(id)
    return row === undefined ? null : { ...this.mapLesson(row), pathId: String(row['path_id']) }
  }

  listCards(pathId: string): LearningCard[] {
    return this.store.handle
      .prepare('SELECT * FROM learning_cards WHERE path_id = ? ORDER BY created_at, rowid')
      .all(pathId)
      .map((row) => this.mapCard(row))
  }

  getCard(id: string): LearningCard | null {
    const row = this.store.handle.prepare('SELECT * FROM learning_cards WHERE id = ?').get(id)
    return row === undefined ? null : this.mapCard(row)
  }

  /**
   * Thay toàn bộ bài và thẻ bằng bản nháp người dùng đã duyệt. Một transaction: bản nháp hỏng ở
   * giữa không để lại lộ trình nửa cũ nửa mới. Thẻ cũ bị xoá theo bài (CASCADE).
   */
  replaceContent(
    pathId: string,
    lessons: readonly NewLearningLesson[],
    cards: readonly NewLearningCard[],
  ): void {
    this.store.transaction(() => {
      this.getPathOrThrow(pathId)
      this.store.handle.prepare('DELETE FROM learning_lessons WHERE path_id = ?').run(pathId)
      const now = this.store.nowIso()
      const lessonIds = lessons.map((lesson, position) => {
        const id = randomUUID()
        const payload: LessonPayload = {
          title: lesson.title,
          body: lesson.body,
          keyPoints: [...lesson.keyPoints],
          sourceIds: [...lesson.sourceIds],
        }
        this.store.handle
          .prepare(
            `INSERT INTO learning_lessons
               (id, path_id, position, unverified, payload_ciphertext, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            pathId,
            position,
            lesson.unverified ? 1 : 0,
            this.encrypt(CTX.lesson, payload),
            now,
          )
        return id
      })
      for (const card of cards) {
        const lessonId = lessonIds[card.lessonIndex]
        if (lessonId === undefined) {
          throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
            safeDetail: 'card points at a lesson outside the draft',
          })
        }
        const payload: CardPayload = { question: card.question, answer: card.answer }
        this.store.handle
          .prepare(
            `INSERT INTO learning_cards
               (id, path_id, lesson_id, ease, due_at, payload_ciphertext, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            randomUUID(),
            pathId,
            lessonId,
            INITIAL_EASE,
            now,
            this.encrypt(CTX.card, payload),
            now,
            now,
          )
      }
      this.touch(pathId)
      this.store.log.info('learning-content-replaced', {
        pathId,
        lessonCount: lessons.length,
        cardCount: cards.length,
      })
    })
  }

  setLessonCompleted(id: string, completed: boolean): void {
    this.store.handle
      .prepare('UPDATE learning_lessons SET completed_at = ? WHERE id = ?')
      .run(completed ? this.store.nowIso() : null, id)
  }

  updateCardSchedule(id: string, schedule: LearningCardSchedule): LearningCard {
    this.store.handle
      .prepare(
        `UPDATE learning_cards
           SET interval_days = ?, ease = ?, reps = ?, lapses = ?, due_at = ?, last_reviewed_at = ?,
               updated_at = ?
         WHERE id = ?`,
      )
      .run(
        schedule.intervalDays,
        schedule.ease,
        schedule.reps,
        schedule.lapses,
        schedule.dueAt,
        schedule.lastReviewedAt,
        this.store.nowIso(),
        id,
      )
    return this.getCardOrThrow(id)
  }

  updateCard(
    id: string,
    patch: { question?: string; answer?: string; suspended?: boolean },
  ): LearningCard {
    const current = this.getCardOrThrow(id)
    const payload: CardPayload = {
      question: patch.question ?? current.question,
      answer: patch.answer ?? current.answer,
    }
    this.store.handle
      .prepare(
        'UPDATE learning_cards SET payload_ciphertext = ?, suspended = ?, updated_at = ? WHERE id = ?',
      )
      .run(
        this.encrypt(CTX.card, payload),
        (patch.suspended ?? current.suspended) ? 1 : 0,
        this.store.nowIso(),
        id,
      )
    return this.getCardOrThrow(id)
  }

  /**
   * Thẻ có `dueAt` TRƯỚC `cutoffIso` (cùng quy ước với `computeProgress`) của các lộ trình đang hoạt động thuộc profile. Thẻ tạm ngưng
   * và lộ trình đã archive không tính.
   */
  listDueCards(
    profileId: string,
    cutoffIso: string,
    pathId?: string,
  ): (LearningCard & { readonly pathTitle: string })[] {
    const rows = this.store.handle
      .prepare(
        `SELECT c.*, p.payload_ciphertext AS path_payload
           FROM learning_cards c JOIN learning_paths p ON p.id = c.path_id
          WHERE p.profile_id = ? AND p.archived_at IS NULL AND c.suspended = 0 AND c.due_at < ?
            ${pathId === undefined ? '' : 'AND c.path_id = ?'}
          ORDER BY c.due_at, c.rowid`,
      )
      .all(...[profileId, cutoffIso, ...(pathId === undefined ? [] : [pathId])])
    return rows.map((row) => ({
      ...this.mapCard(row),
      pathTitle: this.decrypt<PathPayload>(CTX.path, String(row['path_payload'])).title,
    }))
  }

  countDueCards(profileId: string, cutoffIso: string): number {
    return this.count(
      `SELECT COUNT(*) AS c
         FROM learning_cards c JOIN learning_paths p ON p.id = c.path_id
        WHERE p.profile_id = ? AND p.archived_at IS NULL AND c.suspended = 0 AND c.due_at < ?`,
      [profileId, cutoffIso],
    )
  }

  // ── Nội bộ ───────────────────────────────────────────────────────────

  private assertPathCapacity(profileId: string): void {
    const active = this.count(
      'SELECT COUNT(*) AS c FROM learning_paths WHERE profile_id = ? AND archived_at IS NULL',
      [profileId],
    )
    if (active >= LEARNING_LIMITS.pathsPerProfile) {
      throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
        safeDetail: `at most ${String(LEARNING_LIMITS.pathsPerProfile)} active learning paths per profile`,
      })
    }
  }

  private touch(pathId: string): void {
    this.store.handle
      .prepare('UPDATE learning_paths SET updated_at = ? WHERE id = ?')
      .run(this.store.nowIso(), pathId)
  }

  private count(sql: string, params: readonly string[]): number {
    return Number(this.store.handle.prepare(sql).get(...params)?.['c'] ?? 0)
  }

  private getPathOrThrow(id: string): LearningPathRecord {
    const path = this.getPath(id)
    if (path !== null) return path
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, { safeDetail: 'learning path not found' })
  }

  private getCardOrThrow(id: string): LearningCard {
    const card = this.getCard(id)
    if (card !== null) return card
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, { safeDetail: 'learning card not found' })
  }

  private encrypt(context: string, payload: unknown): string {
    return this.store.cipher.encrypt(context, JSON.stringify(payload))
  }

  private decrypt<T>(context: string, ciphertext: string): T {
    return JSON.parse(this.store.cipher.decrypt(context, ciphertext)) as T
  }

  private mapPath(row: Record<string, unknown>): LearningPathRecord {
    const payload = this.decrypt<PathPayload>(CTX.path, String(row['payload_ciphertext']))
    return {
      id: String(row['id']),
      profileId: String(row['profile_id']),
      title: payload.title,
      goal: payload.goal,
      dataScope: String(row['data_scope']) as LearningDataScope,
      archived: row['archived_at'] !== null,
      createdAt: String(row['created_at']),
      updatedAt: String(row['updated_at']),
    }
  }

  private mapSource(row: Record<string, unknown>): LearningSourceRecord {
    const payload = this.decrypt<SourcePayload>(CTX.source, String(row['payload_ciphertext']))
    return {
      id: String(row['id']),
      pathId: String(row['path_id']),
      kind: String(row['kind']) as LearningSourceKind,
      label: payload.label,
      content: payload.content,
      ref: payload.ref,
      charCount: Number(row['char_count']),
      truncated: Number(row['truncated']) === 1,
      available: payload.content !== '',
      createdAt: String(row['created_at']),
    }
  }

  private mapLesson(row: Record<string, unknown>): LearningLesson {
    const payload = this.decrypt<LessonPayload>(CTX.lesson, String(row['payload_ciphertext']))
    return {
      id: String(row['id']),
      position: Number(row['position']),
      title: payload.title,
      body: payload.body,
      keyPoints: payload.keyPoints,
      sourceIds: payload.sourceIds,
      unverified: Number(row['unverified']) === 1,
      completedAt: row['completed_at'] === null ? null : String(row['completed_at']),
    }
  }

  private mapCard(row: Record<string, unknown>): LearningCard {
    const payload = this.decrypt<CardPayload>(CTX.card, String(row['payload_ciphertext']))
    return {
      id: String(row['id']),
      pathId: String(row['path_id']),
      lessonId: String(row['lesson_id']),
      question: payload.question,
      answer: payload.answer,
      intervalDays: Number(row['interval_days']),
      ease: Number(row['ease']),
      reps: Number(row['reps']),
      lapses: Number(row['lapses']),
      dueAt: String(row['due_at']),
      lastReviewedAt: row['last_reviewed_at'] === null ? null : String(row['last_reviewed_at']),
      suspended: Number(row['suspended']) === 1,
    }
  }
}
