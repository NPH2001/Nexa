import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODEX_AUTH_FILE, clearCodexData } from './codex-home.js'

let dir: string | null = null
afterEach(() => {
  if (dir !== null) rmSync(dir, { recursive: true, force: true })
  dir = null
})

/** Dựng lại đúng bố cục codex-cli 0.151.0 để lại sau một phiên (trục 3, S2). */
function codexHomeAfterASession(): string {
  dir = mkdtempSync(join(tmpdir(), 'nexa-codex-home-'))
  for (const file of [
    CODEX_AUTH_FILE,
    'installation_id',
    'logs_2.sqlite',
    'logs_2.sqlite-wal',
    'logs_2.sqlite-shm',
    'state_5.sqlite',
    'memories_1.sqlite',
  ]) {
    writeFileSync(join(dir, file), 'x')
  }
  mkdirSync(join(dir, 'shell_snapshots'))
  writeFileSync(join(dir, 'shell_snapshots', 'snap'), 'x')
  return dir
}

describe('clearCodexData (trục 3, S1/S2)', () => {
  it('xoá log chứa prompt và mọi state, giữ đăng nhập', () => {
    const home = codexHomeAfterASession()

    clearCodexData(home, { keepAuth: true })

    expect(readdirSync(home)).toEqual([CODEX_AUTH_FILE])
  })

  it('xoá cả token khi người dùng yêu cầu xoá credential', () => {
    const home = codexHomeAfterASession()

    clearCodexData(home, { keepAuth: false })

    expect(readdirSync(home)).toEqual([])
  })

  it('thư mục chưa tồn tại là trạng thái sạch, không ném lỗi', () => {
    expect(() =>
      clearCodexData(join(tmpdir(), 'nexa-codex-home-khong-co'), { keepAuth: false }),
    ).not.toThrow()
  })
})
