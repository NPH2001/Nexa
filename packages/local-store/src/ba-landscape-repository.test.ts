import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { Landscape } from '@nexa/ba-kit'
import { BaLandscapeRepository } from './index.js'
import { makeTempStore, type TempStore } from '../../../tests/support/factories.js'

let ctx: TempStore | null = null
afterEach(() => {
  ctx?.cleanup()
  ctx = null
})

const LANDSCAPE: Landscape = {
  nodes: [
    { id: 'a', name: 'Core T24', group: 'core', description: 'Hệ thống lõi', x: 10, y: 20 },
    { id: 'b', name: 'Napas', group: 'payment', description: '', x: 200, y: 20 },
  ],
  edges: [{ id: 'e', from: 'a', to: 'b', protocol: 'ISO 8583', description: '' }],
  flows: [
    {
      id: 'f',
      name: 'Chuyển tiền liên NH',
      description: '',
      steps: [{ id: 's', edgeId: 'e', direction: 'request', message: 'MTI 0200' }],
    },
  ],
}

function tableNames(store: TempStore['store']): string[] {
  return store.handle
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
    .all()
    .map((row) => String(row['name']))
}

describe('migration v16 — ba_landscapes', () => {
  it('tạo bảng, rollback về v15 thì xoá bảng', () => {
    ctx = makeTempStore()
    expect(tableNames(ctx.store)).toContain('ba_landscapes')
    ctx.store.rollbackTo(15)
    expect(tableNames(ctx.store)).not.toContain('ba_landscapes')
  })
})

describe('BaLandscapeRepository', () => {
  it('trả sơ đồ rỗng khi chưa lưu', () => {
    ctx = makeTempStore()
    expect(new BaLandscapeRepository(ctx.store).get(ctx.profileId)).toEqual({
      nodes: [],
      edges: [],
      flows: [],
    })
  })

  it('ghi đè và đọc lại trọn sơ đồ', () => {
    ctx = makeTempStore()
    const repo = new BaLandscapeRepository(ctx.store)
    repo.save(ctx.profileId, { nodes: [], edges: [], flows: [] })
    repo.save(ctx.profileId, LANDSCAPE)

    expect(repo.get(ctx.profileId)).toEqual(LANDSCAPE)
    expect(ctx.store.handle.prepare('SELECT COUNT(*) AS c FROM ba_landscapes').get()?.['c']).toBe(1)
  })

  it('mã hoá nội dung và không ghi tên vào log', () => {
    ctx = makeTempStore()
    new BaLandscapeRepository(ctx.store).save(ctx.profileId, LANDSCAPE)

    expect(ctx.sink.asText()).not.toContain('Core T24')
    ctx.store.close()
    const bytes = readFileSync(ctx.dbPath).toString('utf8')
    expect(bytes).not.toContain('Core T24')
    expect(bytes).not.toContain('Chuyển tiền liên NH')
    expect(bytes).not.toContain('MTI 0200')
  })

  it('xoá theo profile', () => {
    ctx = makeTempStore()
    new BaLandscapeRepository(ctx.store).save(ctx.profileId, LANDSCAPE)
    ctx.store.purgeProfile(ctx.profileId)
    expect(ctx.store.handle.prepare('SELECT COUNT(*) AS c FROM ba_landscapes').get()?.['c']).toBe(0)
  })
})
