import { randomUUID } from 'node:crypto'
import {
  ERROR_CODES,
  NexaError,
  STARTUP_TASKS_PER_PROFILE_MAX,
  type StartupTask,
  type StartupTaskRun,
} from '@nexa/shared-types'
import type { LocalStore } from '../store.js'

const CTX = {
  task: 'startup_tasks.payload',
  run: 'startup_task_runs.payload',
} as const

export interface StartupTaskFields {
  readonly name: string
  readonly instructions: string
  /** Nơi gọi đã kiểm bằng `validateBaseUrl`. */
  readonly feedUrls: readonly string[]
  readonly enabled: boolean
}

type TaskPayload = Pick<StartupTask, 'name' | 'instructions' | 'feedUrls'>
type RunPayload = Omit<StartupTaskRun, 'taskId' | 'status' | 'finishedAt'>

/**
 * Công việc tự động lúc mở app và kết quả mới nhất của nó (openspec `add-startup-tasks`).
 *
 * Mọi nội dung người dùng nhập hay feed trả về đều nằm trong payload mã hoá; log chỉ có id và
 * số đếm.
 */
export class StartupTaskRepository {
  constructor(private readonly store: LocalStore) {}

  list(profileId: string): StartupTask[] {
    return this.store.handle
      .prepare(
        'SELECT * FROM startup_tasks WHERE profile_id = ? ORDER BY created_at ASC, rowid ASC',
      )
      .all(profileId)
      .map((row) => this.mapTask(row))
  }

  get(id: string): StartupTask | null {
    const row = this.store.handle.prepare('SELECT * FROM startup_tasks WHERE id = ?').get(id)
    return row === undefined ? null : this.mapTask(row)
  }

  create(profileId: string, fields: StartupTaskFields): StartupTask {
    return this.store.transaction(() => {
      const count = Number(
        this.store.handle
          .prepare('SELECT COUNT(*) AS c FROM startup_tasks WHERE profile_id = ?')
          .get(profileId)?.['c'] ?? 0,
      )
      if (count >= STARTUP_TASKS_PER_PROFILE_MAX) {
        throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
          safeDetail: `at most ${String(STARTUP_TASKS_PER_PROFILE_MAX)} startup tasks per profile`,
        })
      }
      const id = randomUUID()
      const now = this.store.nowIso()
      this.store.handle
        .prepare(
          `INSERT INTO startup_tasks (id, profile_id, enabled, payload_ciphertext, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(id, profileId, fields.enabled ? 1 : 0, this.encryptTask(fields), now, now)
      this.store.log.info('startup-task-created', {
        taskId: id,
        feedCount: fields.feedUrls.length,
      })
      return this.getOrThrow(id)
    })
  }

  update(id: string, fields: StartupTaskFields): StartupTask {
    this.getOrThrow(id)
    this.store.handle
      .prepare(
        'UPDATE startup_tasks SET enabled = ?, payload_ciphertext = ?, updated_at = ? WHERE id = ?',
      )
      .run(fields.enabled ? 1 : 0, this.encryptTask(fields), this.store.nowIso(), id)
    this.store.log.info('startup-task-updated', { taskId: id, feedCount: fields.feedUrls.length })
    return this.getOrThrow(id)
  }

  setEnabled(id: string, enabled: boolean): StartupTask {
    this.getOrThrow(id)
    this.store.handle
      .prepare('UPDATE startup_tasks SET enabled = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, this.store.nowIso(), id)
    return this.getOrThrow(id)
  }

  /** Kết quả đã lưu đi theo CASCADE; hội thoại "Hỏi tiếp" độc lập nên còn nguyên. */
  delete(id: string): void {
    this.getOrThrow(id)
    this.store.handle.prepare('DELETE FROM startup_tasks WHERE id = ?').run(id)
    this.store.log.info('startup-task-deleted', { taskId: id })
  }

  /** Ghi đè kết quả mới nhất — không giữ lịch sử (spec `startup-tasks`). */
  saveRun(run: StartupTaskRun): void {
    const { taskId, status, finishedAt, ...payload } = run
    this.store.handle
      .prepare(
        `INSERT INTO startup_task_runs (task_id, status, finished_at, payload_ciphertext)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET
           status = excluded.status,
           finished_at = excluded.finished_at,
           payload_ciphertext = excluded.payload_ciphertext`,
      )
      .run(
        taskId,
        status,
        finishedAt,
        this.store.cipher.encrypt(CTX.run, JSON.stringify(payload satisfies RunPayload)),
      )
  }

  getRun(taskId: string): StartupTaskRun | null {
    const row = this.store.handle
      .prepare('SELECT * FROM startup_task_runs WHERE task_id = ?')
      .get(taskId)
    if (row === undefined) return null
    const payload = JSON.parse(
      this.store.cipher.decrypt(CTX.run, String(row['payload_ciphertext'])),
    ) as RunPayload
    return {
      ...payload,
      taskId,
      status: String(row['status']) as StartupTaskRun['status'],
      finishedAt: String(row['finished_at']),
    }
  }

  private encryptTask(fields: StartupTaskFields): string {
    const payload: TaskPayload = {
      name: fields.name,
      instructions: fields.instructions,
      feedUrls: fields.feedUrls,
    }
    return this.store.cipher.encrypt(CTX.task, JSON.stringify(payload))
  }

  private getOrThrow(id: string): StartupTask {
    const task = this.get(id)
    if (task !== null) return task
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, { safeDetail: 'startup task not found' })
  }

  private mapTask(row: Record<string, unknown>): StartupTask {
    const payload = JSON.parse(
      this.store.cipher.decrypt(CTX.task, String(row['payload_ciphertext'])),
    ) as TaskPayload
    return {
      id: String(row['id']),
      profileId: String(row['profile_id']),
      name: payload.name,
      instructions: payload.instructions,
      feedUrls: payload.feedUrls,
      enabled: Number(row['enabled']) === 1,
      createdAt: String(row['created_at']),
      updatedAt: String(row['updated_at']),
    }
  }
}
