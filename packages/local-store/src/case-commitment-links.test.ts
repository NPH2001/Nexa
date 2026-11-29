import { afterEach, describe, expect, it } from 'vitest'
import { runBankChecklistReview, type BankChecklistTemplate } from '@nexa/document-checklist'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BankChecklistRepository,
  CommitmentRepository,
  ConversationRepository,
  LocalStore,
  MIGRATIONS,
  ProfileRepository,
  openDatabase,
} from './index.js'
import {
  makeTempStore,
  testCipher,
  testLogger,
  type TempStore,
} from '../../../tests/support/factories.js'

/**
 * Quan hệ cam kết ↔ hồ sơ (openspec `connect-today-commitments-and-cases`, D1/D2/D6).
 */

let ctx: TempStore | null = null
afterEach(() => {
  ctx?.cleanup()
  ctx = null
})

function setup(): {
  ctx: TempStore
  commitments: CommitmentRepository
  cases: BankChecklistRepository
  createCase: (title?: string, profileId?: string) => string
} {
  ctx = makeTempStore()
  const store = ctx.store
  const cases = new BankChecklistRepository(store)
  const profileId = ctx.profileId
  return {
    ctx,
    commitments: new CommitmentRepository(store),
    cases,
    createCase: (title = 'KYC khách hàng A', owner = profileId) =>
      cases.create({ profileId: owner, title, templateId: 'kyc', templateVersion: '1' }).id,
  }
}

function count(store: LocalStore, table: string): number {
  return Number(store.handle.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()?.['c'])
}

describe('migration v14 — case-commitment-links', () => {
  it('thêm case_id (FK SET NULL), data_scope có CHECK và index theo profile + hồ sơ', () => {
    ctx = makeTempStore()
    const db = ctx.store.handle

    const columns = db.prepare('PRAGMA table_info(commitments)').all()
    expect(columns.find((column) => column['name'] === 'case_id')).toMatchObject({ notnull: 0 })
    expect(columns.find((column) => column['name'] === 'data_scope')).toMatchObject({
      notnull: 1,
      dflt_value: "'standard'",
    })

    const fk = db
      .prepare('PRAGMA foreign_key_list(commitments)')
      .all()
      .find((foreignKey) => foreignKey['from'] === 'case_id')
    expect(fk).toMatchObject({ table: 'bank_checklist_cases', on_delete: 'SET NULL' })

    const index = db
      .prepare('PRAGMA index_info(idx_commitments_profile_case)')
      .all()
      .map((column) => String(column['name']))
    expect(index).toEqual(['profile_id', 'case_id'])

    const now = new Date().toISOString()
    expect(() =>
      db
        .prepare(
          `INSERT INTO commitments (id, profile_id, title_ciphertext, status, created_at, updated_at, data_scope)
           VALUES (?, ?, 'x', 'active', ?, ?, 'public')`,
        )
        .run(randomUUID(), ctx?.profileId ?? '', now, now),
    ).toThrow()
  })

  it('nâng cấp DB v13 có cam kết: giữ dữ liệu, caseId=null, dataScope=standard', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexa-mig14-'))
    const dbPath = join(dir, 'nexa.db')
    try {
      const raw = openDatabase(dbPath, 'node:sqlite')
      try {
        raw.exec('PRAGMA foreign_keys = ON')
        raw.exec(
          'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);',
        )
        for (const migration of MIGRATIONS.filter((m) => m.version <= 13)) {
          raw.exec(migration.up)
          raw
            .prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)')
            .run(migration.version, migration.name, 'x')
        }
        raw.prepare('INSERT INTO profiles VALUES (?, ?, ?, ?)').run('p1', 'os:1', 'Tester', 'x')
        raw
          .prepare(
            `INSERT INTO commitments (id, profile_id, title_ciphertext, status, due_at, created_at, updated_at)
             VALUES ('c-old', 'p1', 'cipher-cu', 'blocked', '2026-09-01T00:00:00.000Z', 'x', 'y')`,
          )
          .run()
      } finally {
        raw.close()
      }

      const { logger } = testLogger()
      const store = LocalStore.open({
        path: dbPath,
        cipher: testCipher(),
        logger,
        driver: 'node:sqlite',
      })
      try {
        const row = store.handle.prepare("SELECT * FROM commitments WHERE id = 'c-old'").get()
        expect(row).toMatchObject({
          title_ciphertext: 'cipher-cu',
          status: 'blocked',
          due_at: '2026-09-01T00:00:00.000Z',
          updated_at: 'y',
          case_id: null,
          data_scope: 'standard',
        })
      } finally {
        store.close()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rollback thủ công về v13 bỏ được hai cột mới', () => {
    ctx = makeTempStore()
    ctx.store.rollbackTo(13)
    const names = ctx.store.handle
      .prepare('PRAGMA table_info(commitments)')
      .all()
      .map((column) => String(column['name']))
    expect(names).not.toContain('case_id')
    expect(names).not.toContain('data_scope')
  })
})

describe('cam kết gắn hồ sơ', () => {
  it('tạo từ hồ sơ: lưu caseId, nhãn internal_only và chỉ hiện trong danh sách của hồ sơ đó', () => {
    const { commitments, createCase, ctx } = setup()
    const caseA = createCase('Hồ sơ A')
    const caseB = createCase('Hồ sơ B')

    const created = commitments.create({
      profileId: ctx.profileId,
      title: 'Bổ sung sao kê lương',
      caseId: caseA,
    })
    commitments.create({ profileId: ctx.profileId, title: 'Việc riêng' })

    expect(created).toMatchObject({ caseId: caseA, dataScope: 'internal_only', status: 'active' })
    expect(commitments.list(ctx.profileId, { caseId: caseA }).map((c) => c.id)).toEqual([
      created.id,
    ])
    expect(commitments.list(ctx.profileId, { caseId: caseB })).toEqual([])
    expect(commitments.list(ctx.profileId)).toHaveLength(2)
  })

  it('cam kết tạo không có hồ sơ giữ nhãn standard', () => {
    const { commitments, ctx } = setup()
    expect(commitments.create({ profileId: ctx.profileId, title: 'Thường' })).toMatchObject({
      caseId: null,
      dataScope: 'standard',
    })
  })

  it('gắn → chuyển → gỡ giữ nguyên id, lifecycle, lịch nhắc, nguồn và không hạ nhãn', () => {
    const { commitments, createCase, ctx } = setup()
    const conversation = new ConversationRepository(ctx.store).create(ctx.profileId, 'Nguồn', null)
    const caseA = createCase('Hồ sơ A')
    const caseB = createCase('Hồ sơ B')
    const original = commitments.create({
      profileId: ctx.profileId,
      title: 'Gọi lại khách',
      status: 'blocked',
      dueAt: '2026-09-05T02:00:00.000Z',
      checkInAt: '2026-09-03T02:00:00.000Z',
      sourceConversationId: conversation.id,
    })
    const stable = {
      id: original.id,
      status: 'blocked',
      dueAt: original.dueAt,
      checkInAt: original.checkInAt,
      sourceConversationId: conversation.id,
    }

    expect(commitments.update(original.id, { caseId: caseA })).toMatchObject({
      ...stable,
      caseId: caseA,
      dataScope: 'internal_only',
    })

    commitments.update(original.id, { caseId: caseB })
    expect(commitments.list(ctx.profileId, { caseId: caseA })).toEqual([])
    expect(commitments.list(ctx.profileId, { caseId: caseB }).map((c) => c.id)).toEqual([
      original.id,
    ])

    expect(commitments.update(original.id, { caseId: null })).toMatchObject({
      ...stable,
      caseId: null,
      dataScope: 'internal_only',
    })
  })

  it('từ chối hồ sơ khác profile hoặc không tồn tại và không đổi nội dung đi kèm', () => {
    const { commitments, createCase, ctx } = setup()
    const other = new ProfileRepository(ctx.store).ensure(`other-${randomUUID()}`, 'Other')
    const foreignCase = createCase('Hồ sơ người khác', other.id)
    const own = commitments.create({ profileId: ctx.profileId, title: 'Trước' })

    for (const caseId of [foreignCase, randomUUID()]) {
      expect(() => commitments.update(own.id, { title: 'Sau', caseId })).toThrow(
        'Dữ liệu gửi lên không hợp lệ.',
      )
      expect(() => commitments.create({ profileId: ctx.profileId, title: 'Mới', caseId })).toThrow(
        'Dữ liệu gửi lên không hợp lệ.',
      )
    }

    expect(commitments.get(own.id)).toMatchObject({
      title: 'Trước',
      caseId: null,
      dataScope: 'standard',
    })
    expect(count(ctx.store, 'commitments')).toBe(1)
  })

  it('lỗi giữa transaction rollback cả nội dung lẫn liên kết', () => {
    const { commitments, createCase, ctx } = setup()
    const caseA = createCase()
    const own = commitments.create({ profileId: ctx.profileId, title: 'Trước' })

    expect(() =>
      ctx.store.transaction(() => {
        commitments.update(own.id, { title: 'Sau', caseId: caseA })
        throw new Error('lỗi giả lập sau khi ghi')
      }),
    ).toThrow('lỗi giả lập')

    expect(commitments.get(own.id)).toMatchObject({
      title: 'Trước',
      caseId: null,
      dataScope: 'standard',
    })
  })

  it('xoá hồ sơ gỡ liên kết nhưng giữ cam kết, lifecycle, lịch nhắc và nhãn nội bộ', () => {
    const { commitments, cases, createCase, ctx } = setup()
    const caseA = createCase()
    const linked = commitments.create({
      profileId: ctx.profileId,
      title: 'Nộp bổ sung',
      dueAt: '2026-09-10T02:00:00.000Z',
      caseId: caseA,
    })

    cases.delete(caseA)

    expect(commitments.get(linked.id)).toEqual({ ...linked, caseId: null })
    expect(commitments.get(linked.id)?.dataScope).toBe('internal_only')
  })

  it('xoá cam kết không xoá hồ sơ hay báo cáo checklist', () => {
    const { commitments, cases, createCase, ctx } = setup()
    const caseA = createCase()
    const linked = commitments.create({ profileId: ctx.profileId, title: 'Xoá', caseId: caseA })

    commitments.delete(linked.id)

    expect(cases.get(caseA)).not.toBeNull()
    expect(count(ctx.store, 'bank_checklist_cases')).toBe(1)
  })

  it('purge profile xoá cả hồ sơ, cam kết và liên kết', () => {
    const { commitments, createCase, ctx } = setup()
    commitments.create({ profileId: ctx.profileId, title: 'Gắn', caseId: createCase() })

    ctx.store.purgeProfile(ctx.profileId)

    expect(count(ctx.store, 'commitments')).toBe(0)
    expect(count(ctx.store, 'bank_checklist_cases')).toBe(0)
  })

  it('nội dung vẫn là ciphertext và log chỉ có id/enum', () => {
    const { commitments, createCase, ctx } = setup()
    const caseA = createCase()
    const created = commitments.create({
      profileId: ctx.profileId,
      title: 'Thu nhập 85 triệu của khách',
      nextAction: 'Đối chiếu sao kê ngân hàng',
      caseId: caseA,
    })
    commitments.update(created.id, { caseId: null })

    const raw = ctx.store.handle
      .prepare('SELECT title_ciphertext, next_action_ciphertext FROM commitments WHERE id = ?')
      .get(created.id)
    expect(String(raw?.['title_ciphertext'])).not.toContain('85 triệu')
    expect(String(raw?.['next_action_ciphertext'])).not.toContain('sao kê')

    const logged = ctx.sink.asText()
    expect(logged).toContain('commitment-updated')
    expect(logged).not.toContain('85 triệu')
    expect(logged).not.toContain('Đối chiếu sao kê')
    expect(logged).not.toContain('KYC khách hàng A')
  })
})

describe('lifecycle cam kết độc lập với kết quả checklist', () => {
  const template: BankChecklistTemplate = {
    id: 'kyc',
    version: '1',
    name: 'KYC',
    caseType: 'retail_kyc',
    requirements: [
      {
        id: 'identity-document',
        label: 'Giấy tờ định danh',
        acceptedDocumentTypes: ['national_id'],
        requiredFields: ['full_name'],
      },
    ],
    crossChecks: [],
  }

  function reviewedCase(): {
    ctx: TempStore
    commitments: CommitmentRepository
    cases: BankChecklistRepository
    caseId: string
  } {
    const { commitments, cases, createCase, ctx } = setup()
    const caseId = createCase()
    cases.addDocument({
      caseId,
      fileName: 'cccd.pdf',
      sourcePathHash: 'c'.repeat(64),
      output: {
        documentType: 'national_id',
        needsReview: false,
        fields: [{ key: 'full_name', value: 'A', sourceLabel: 'trang 1', needsReview: false }],
      },
      suspectedScan: false,
      truncated: false,
    })
    return { ctx, commitments, cases, caseId }
  }

  it('checklist đạt mọi mục không hoàn thành cam kết liên quan', () => {
    const { ctx, commitments, cases, caseId } = reviewedCase()
    const linked = commitments.create({ profileId: ctx.profileId, title: 'Gửi hồ sơ', caseId })

    const report = runBankChecklistReview(template, cases.listDocuments(caseId), new Date())
    expect(report.items.every((item) => item.status === 'passed')).toBe(true)
    cases.saveReview(caseId, report)

    expect(commitments.get(linked.id)).toEqual(linked)
  })

  it('hoàn thành cam kết mở cuối cùng không đổi trạng thái hồ sơ hay báo cáo', () => {
    const { ctx, commitments, cases, caseId } = reviewedCase()
    const report = cases.saveReview(
      caseId,
      runBankChecklistReview(template, cases.listDocuments(caseId), new Date()),
    )
    const before = cases.get(caseId)
    const last = commitments.create({ profileId: ctx.profileId, title: 'Việc cuối', caseId })

    commitments.update(last.id, { status: 'completed' })
    commitments.update(last.id, { status: 'active' })

    expect(cases.get(caseId)).toEqual(before)
    expect(cases.latestReview(caseId)?.id).toBe(report.id)
    expect(commitments.get(last.id)).toMatchObject({ id: last.id, status: 'active', caseId })
  })
})
