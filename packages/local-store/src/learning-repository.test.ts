import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { LEARNING_LIMITS } from '@nexa/shared-types'
import { LearningRepository, ProfileRepository } from './index.js'
import { makeTempStore, type TempStore } from '../../../tests/support/factories.js'

let ctx: TempStore | null = null
afterEach(() => {
  ctx?.cleanup()
  ctx = null
})

function setup() {
  ctx = makeTempStore()
  return { ctx, repo: new LearningRepository(ctx.store) }
}

const lesson = (title: string) => ({
  title,
  body: `Nội dung ${title}`,
  keyPoints: ['Ý chính'],
  sourceIds: [],
  unverified: true,
})

describe('migration v19 — learning-space', () => {
  it('rollback về v18 bỏ hết bảng tự học', () => {
    const { ctx, repo } = setup()
    repo.createPath(ctx.profileId, { title: 'A', goal: '' })
    ctx.store.rollbackTo(18)
    const tables = ctx.store.handle
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'learning_%'`)
      .all()
    expect(tables).toHaveLength(0)
  })
})

describe('LearningRepository', () => {
  it('tạo, sửa, archive và khôi phục lộ trình', () => {
    const { ctx, repo } = setup()
    const path = repo.createPath(ctx.profileId, { title: 'Kafka', goal: 'Hiểu partition' })
    expect(path).toMatchObject({ title: 'Kafka', goal: 'Hiểu partition', dataScope: 'standard' })
    expect(repo.updatePath(path.id, { title: 'Kafka cơ bản' }).goal).toBe('Hiểu partition')
    repo.setArchived(path.id, true)
    expect(repo.listPaths(ctx.profileId)).toHaveLength(0)
    expect(repo.listPaths(ctx.profileId, { includeArchived: true })).toHaveLength(1)
    repo.setArchived(path.id, false)
    expect(repo.listPaths(ctx.profileId)).toHaveLength(1)
  })

  it('trần số lộ trình đang hoạt động', () => {
    const { ctx, repo } = setup()
    for (let i = 0; i < LEARNING_LIMITS.pathsPerProfile; i++) {
      repo.createPath(ctx.profileId, { title: `P${String(i)}`, goal: '' })
    }
    expect(() => repo.createPath(ctx.profileId, { title: 'Thừa', goal: '' })).toThrow()
  })

  it('trần số nguồn mỗi lộ trình', () => {
    const { ctx, repo } = setup()
    const path = repo.createPath(ctx.profileId, { title: 'A', goal: '' })
    const source = {
      kind: 'topic' as const,
      label: 't',
      content: 't',
      charCount: 1,
      ref: '',
      truncated: false,
    }
    for (let i = 0; i < LEARNING_LIMITS.sourcesPerPath; i++) repo.addSource(path.id, source)
    expect(() => repo.addSource(path.id, source)).toThrow()
  })

  it('nhãn internal_only một chiều', () => {
    const { ctx, repo } = setup()
    const path = repo.createPath(ctx.profileId, { title: 'A', goal: '' })
    repo.markInternalOnly(path.id)
    repo.updatePath(path.id, { title: 'B' })
    expect(repo.getPath(path.id)?.dataScope).toBe('internal_only')
  })

  it('thay nội dung: bài theo thứ tự, thẻ gắn đúng bài, đến hạn ngay', () => {
    const { ctx, repo } = setup()
    const path = repo.createPath(ctx.profileId, { title: 'A', goal: '' })
    repo.replaceContent(
      path.id,
      [lesson('Một'), lesson('Hai')],
      [{ lessonIndex: 1, question: 'Q?', answer: 'A.' }],
    )
    const lessons = repo.listLessons(path.id)
    expect(lessons.map((l) => l.title)).toEqual(['Một', 'Hai'])
    const [card] = repo.listCards(path.id)
    expect(card).toMatchObject({ lessonId: lessons[1]?.id, reps: 0, intervalDays: 0 })
    expect(repo.countDueCards(ctx.profileId, new Date(Date.now() + 1000).toISOString())).toBe(1)

    // Soạn lại thay hẳn — thẻ cũ đi theo bài cũ.
    repo.replaceContent(path.id, [lesson('Mới')], [])
    expect(repo.listCards(path.id)).toHaveLength(0)
  })

  it('thẻ trỏ ra ngoài bản nháp ⇒ không ghi gì', () => {
    const { ctx, repo } = setup()
    const path = repo.createPath(ctx.profileId, { title: 'A', goal: '' })
    expect(() =>
      repo.replaceContent(
        path.id,
        [lesson('Một')],
        [{ lessonIndex: 3, question: 'Q', answer: 'A' }],
      ),
    ).toThrow()
    expect(repo.listLessons(path.id)).toHaveLength(0)
  })

  it('thẻ tạm ngưng và lộ trình archive không tính là đến hạn', () => {
    const { ctx, repo } = setup()
    const a = repo.createPath(ctx.profileId, { title: 'A', goal: '' })
    const b = repo.createPath(ctx.profileId, { title: 'B', goal: '' })
    const card = { lessonIndex: 0, question: 'Q', answer: 'A' }
    repo.replaceContent(a.id, [lesson('x')], [card, card])
    repo.replaceContent(b.id, [lesson('y')], [card])
    const cutoff = new Date(Date.now() + 1000).toISOString()
    const first = repo.listCards(a.id)[0]
    if (first === undefined) throw new Error('missing card')
    repo.updateCard(first.id, { suspended: true })
    repo.setArchived(b.id, true)
    expect(repo.countDueCards(ctx.profileId, cutoff)).toBe(1)
    expect(repo.listDueCards(ctx.profileId, cutoff)[0]?.pathTitle).toBe('A')
  })

  it('xoá lộ trình xoá theo nguồn, bài và thẻ', () => {
    const { ctx, repo } = setup()
    const path = repo.createPath(ctx.profileId, { title: 'A', goal: '' })
    repo.addSource(path.id, {
      kind: 'topic',
      label: 't',
      content: 't',
      charCount: 1,
      ref: '',
      truncated: false,
    })
    repo.replaceContent(path.id, [lesson('x')], [{ lessonIndex: 0, question: 'Q', answer: 'A' }])
    repo.deletePath(path.id)
    for (const table of ['learning_sources', 'learning_lessons', 'learning_cards']) {
      expect(ctx.store.handle.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.['n']).toBe(0)
    }
  })

  it('purge profile xoá sạch tự học của profile đó', () => {
    const { ctx, repo } = setup()
    const other = new ProfileRepository(ctx.store).ensure('other:account', 'Khác')
    repo.createPath(ctx.profileId, { title: 'Của tôi', goal: '' })
    const kept = repo.createPath(other.id, { title: 'Giữ', goal: '' })
    ctx.store.purgeProfile(ctx.profileId)
    expect(repo.listPaths(ctx.profileId, { includeArchived: true })).toHaveLength(0)
    expect(repo.getPath(kept.id)).not.toBeNull()
  })

  it('không để lộ nội dung ở dạng plaintext trong file DB', () => {
    const { ctx, repo } = setup()
    const path = repo.createPath(ctx.profileId, { title: 'BimatTieuDe', goal: 'BimatMucTieu' })
    repo.addSource(path.id, {
      kind: 'document',
      label: 'BimatNhan',
      content: 'BimatNoiDung',
      charCount: 12,
      ref: '',
      truncated: false,
    })
    repo.replaceContent(
      path.id,
      [{ ...lesson('BimatBai'), body: 'BimatThanBai' }],
      [{ lessonIndex: 0, question: 'BimatCauHoi', answer: 'BimatDapAn' }],
    )
    ctx.store.handle.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const raw = readFileSync(ctx.dbPath).toString('latin1')
    for (const secret of [
      'BimatTieuDe',
      'BimatMucTieu',
      'BimatNhan',
      'BimatNoiDung',
      'BimatBai',
      'BimatThanBai',
      'BimatCauHoi',
      'BimatDapAn',
    ]) {
      expect(raw).not.toContain(secret)
    }
  })
})
