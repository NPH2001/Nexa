import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { StartupTaskRun } from '@nexa/shared-types'
import { ProfileRepository, StartupTaskRepository } from './index.js'
import { makeTempStore, type TempStore } from '../../../tests/support/factories.js'

let ctx: TempStore | null = null
afterEach(() => {
  ctx?.cleanup()
  ctx = null
})

const FIELDS = {
  name: 'Tin AI bí mật',
  instructions: 'Nhóm theo hãng',
  feedUrls: ['https://secret-feed.example/rss?token=abc'],
  enabled: true,
}

const RUN: StartupTaskRun = {
  taskId: '',
  status: 'partial',
  dataDate: '2026-11-28',
  finishedAt: '2026-11-29T01:00:00.000Z',
  summary: 'Tóm tắt riêng tư',
  summaryStatus: 'ok',
  entries: [
    {
      title: 'Bài viết đặc biệt',
      link: 'https://a.example/1',
      source: 'a.example',
      publishedAt: '2026-11-28T03:00:00.000Z',
    },
  ],
  truncatedCount: 0,
  feedErrors: [{ host: 'b.example', code: 'timeout', httpStatus: null }],
}

function tableNames(store: TempStore['store']): string[] {
  return store.handle
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
    .all()
    .map((row) => String(row['name']))
}

describe('migration v17 — startup_tasks', () => {
  it('tạo hai bảng, rollback về v16 thì xoá', () => {
    ctx = makeTempStore()
    expect(tableNames(ctx.store)).toEqual(
      expect.arrayContaining(['startup_tasks', 'startup_task_runs']),
    )
    ctx.store.rollbackTo(16)
    expect(tableNames(ctx.store)).not.toContain('startup_tasks')
    expect(tableNames(ctx.store)).not.toContain('startup_task_runs')
  })
})

describe('StartupTaskRepository', () => {
  it('tạo, sửa, bật/tắt và liệt kê theo profile', () => {
    ctx = makeTempStore()
    const repo = new StartupTaskRepository(ctx.store)
    const task = repo.create(ctx.profileId, FIELDS)
    expect(task).toMatchObject({ ...FIELDS, profileId: ctx.profileId })

    const updated = repo.update(task.id, { ...FIELDS, name: 'Tin AI', enabled: false })
    expect(updated).toMatchObject({ name: 'Tin AI', enabled: false })
    expect(repo.setEnabled(task.id, true).enabled).toBe(true)

    const other = new ProfileRepository(ctx.store).ensure('other:account', 'Other')
    repo.create(other.id, FIELDS)
    expect(repo.list(ctx.profileId).map((t) => t.id)).toEqual([task.id])
  })

  it('từ chối công việc thứ sáu của một profile', () => {
    ctx = makeTempStore()
    const repo = new StartupTaskRepository(ctx.store)
    for (let i = 0; i < 5; i++) repo.create(ctx.profileId, FIELDS)
    const detail = (() => {
      try {
        repo.create(ctx.profileId, FIELDS)
        return null
      } catch (error) {
        return (error as { safeDetail?: string }).safeDetail
      }
    })()
    expect(detail).toMatch(/at most 5/)
    expect(repo.list(ctx.profileId)).toHaveLength(5)
  })

  it('ghi đè kết quả mới nhất và xoá theo công việc', () => {
    ctx = makeTempStore()
    const repo = new StartupTaskRepository(ctx.store)
    const task = repo.create(ctx.profileId, FIELDS)
    expect(repo.getRun(task.id)).toBeNull()

    repo.saveRun({ ...RUN, taskId: task.id })
    repo.saveRun({ ...RUN, taskId: task.id, status: 'ok', feedErrors: [] })
    expect(repo.getRun(task.id)).toEqual({ ...RUN, taskId: task.id, status: 'ok', feedErrors: [] })
    expect(
      ctx.store.handle.prepare('SELECT COUNT(*) AS c FROM startup_task_runs').get()?.['c'],
    ).toBe(1)

    repo.delete(task.id)
    expect(repo.get(task.id)).toBeNull()
    expect(repo.getRun(task.id)).toBeNull()
  })

  it('mã hoá nội dung và không ghi nội dung vào log', () => {
    ctx = makeTempStore()
    const repo = new StartupTaskRepository(ctx.store)
    const task = repo.create(ctx.profileId, FIELDS)
    repo.saveRun({ ...RUN, taskId: task.id })

    const log = ctx.sink.asText()
    for (const secret of ['Tin AI bí mật', 'secret-feed', 'Tóm tắt riêng tư']) {
      expect(log).not.toContain(secret)
    }
    ctx.store.close()
    const bytes = readFileSync(ctx.dbPath).toString('utf8')
    for (const secret of [
      'Tin AI bí mật',
      'secret-feed',
      'Tóm tắt riêng tư',
      'Bài viết đặc biệt',
    ]) {
      expect(bytes).not.toContain(secret)
    }
  })

  it('xoá theo profile', () => {
    ctx = makeTempStore()
    const repo = new StartupTaskRepository(ctx.store)
    repo.saveRun({ ...RUN, taskId: repo.create(ctx.profileId, FIELDS).id })
    ctx.store.purgeProfile(ctx.profileId)
    expect(ctx.store.handle.prepare('SELECT COUNT(*) AS c FROM startup_tasks').get()?.['c']).toBe(0)
    expect(
      ctx.store.handle.prepare('SELECT COUNT(*) AS c FROM startup_task_runs').get()?.['c'],
    ).toBe(0)
  })
})
