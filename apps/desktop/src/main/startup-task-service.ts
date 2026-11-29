import {
  ERROR_CODES,
  NexaError,
  type StartupTask,
  type StartupTaskRun,
  type StartupTaskSaveResult,
  type StartupTaskView,
} from '@nexa/shared-types'
import type { Logger } from '@nexa/observability'
import type { UrlPolicy } from '@nexa/security'
import type {
  ConversationRepository,
  StartupTaskFields,
  StartupTaskRepository,
} from '@nexa/local-store'
import { isDue, selectEntries, type FeedEntry } from '@nexa/startup-tasks'
import { fetchFeed, validateFeedUrl, type FeedFetch } from './startup-task-feeds.js'
import { summarizeStartupTask, type StartupSummaryDeps } from './startup-task-summary.js'

/**
 * Công việc tự động lúc mở app (openspec `add-startup-tasks`, D3).
 *
 * Chạy một lần sau khi cửa sổ đã hiện, tuần tự từng công việc, không có timer. Trạng thái "đang
 * chạy" chỉ nằm trong RAM; renderer biết có thay đổi qua `onChanged` rồi tự đọc lại danh sách.
 */

export interface StartupTaskServiceDeps {
  readonly profileId: string
  readonly repository: StartupTaskRepository
  readonly conversations: Pick<ConversationRepository, 'create' | 'appendMessage'>
  /** `features.startupTasks` — đọc mỗi lần để IT/người dùng tắt là có hiệu lực ngay. */
  readonly enabled: () => boolean
  readonly urlPolicy: () => UrlPolicy
  readonly fetch: FeedFetch
  readonly summary: StartupSummaryDeps
  readonly logger: Logger
  readonly onChanged?: () => void
  readonly now?: () => Date
  readonly timeZoneOffsetMinutes?: () => number
}

export interface StartupTaskSaveInput {
  readonly id?: string | undefined
  readonly name: string
  readonly instructions: string
  readonly feedUrls: readonly string[]
  readonly enabled: boolean
}

export class StartupTaskService {
  private readonly running = new Set<string>()

  constructor(private readonly deps: StartupTaskServiceDeps) {}

  list(): StartupTaskView[] {
    this.requireEnabled()
    return this.deps.repository.list(this.deps.profileId).map((task) => this.view(task))
  }

  /**
   * Link có đúng là một bài Nexa đã tự tải trong lượt chạy gần nhất không — để thẻ công việc và tin
   * tiếp nối mở được bài từ feed bất kỳ mà không mở cửa cho link do model sinh (phản biện trục 1,
   * F5). So khớp nguyên URL, không theo host. Tính năng tắt thì không có link nào.
   */
  isFetchedEntryLink(url: string): boolean {
    if (!this.deps.enabled()) return false
    return this.deps.repository
      .list(this.deps.profileId)
      .some((task) => this.deps.repository.getRun(task.id)?.entries.some((e) => e.link === url))
  }

  save(input: StartupTaskSaveInput): StartupTaskSaveResult {
    this.requireEnabled()
    const policy = this.deps.urlPolicy()
    const feedUrls: string[] = []
    const invalidFeeds: { index: number; reason: 'invalid_url' | 'domain_not_allowed' }[] = []
    input.feedUrls.forEach((raw, index) => {
      try {
        feedUrls.push(validateFeedUrl(raw, policy))
      } catch (error) {
        const domain = NexaError.is(error) && error.code === ERROR_CODES.DOMAIN_NOT_ALLOWED
        invalidFeeds.push({ index, reason: domain ? 'domain_not_allowed' : 'invalid_url' })
      }
    })
    if (invalidFeeds.length > 0) return { ok: false, invalidFeeds }

    const fields: StartupTaskFields = {
      name: input.name,
      instructions: input.instructions,
      feedUrls: [...new Set(feedUrls)],
      enabled: input.enabled,
    }
    const task =
      input.id === undefined
        ? this.deps.repository.create(this.deps.profileId, fields)
        : (this.requireOwned(input.id), this.deps.repository.update(input.id, fields))
    return { ok: true, task }
  }

  delete(id: string): void {
    this.requireEnabled()
    this.requireOwned(id)
    this.deps.repository.delete(id)
  }

  setEnabled(id: string, enabled: boolean): StartupTaskView {
    this.requireEnabled()
    this.requireOwned(id)
    return this.view(this.deps.repository.setEnabled(id, enabled))
  }

  /** Gọi một lần lúc khởi động. Không bao giờ ném — lỗi đã nằm trong kết quả từng công việc. */
  async runDueTasks(): Promise<void> {
    if (!this.deps.enabled()) return
    const now = this.now()
    const due = this.deps.repository
      .list(this.deps.profileId)
      .filter(
        (task) =>
          task.enabled &&
          !this.running.has(task.id) &&
          isDue(this.deps.repository.getRun(task.id), now, this.offsetMinutes()),
      )
    for (const task of due) await this.run(task)
  }

  /** Nút "Chạy lại" / "Chạy thử": bỏ qua `isDue`, nhưng không chạy chồng một lượt đang chạy. */
  async runNow(id: string): Promise<StartupTaskView> {
    this.requireEnabled()
    const task = this.requireOwned(id)
    if (this.running.has(id)) {
      throw new NexaError(ERROR_CODES.OPERATION_ALREADY_RUNNING, {
        safeDetail: 'startup task is already running',
      })
    }
    await this.run(task)
    return this.view(this.requireOwned(id))
  }

  /** Mở hội thoại mới có sẵn kết quả. Nội dung dựng từ bản đã lưu, không nhận từ renderer. */
  followUp(id: string): { readonly conversationId: string } {
    this.requireEnabled()
    const task = this.requireOwned(id)
    const run = this.deps.repository.getRun(id)
    if (run === null) {
      throw new NexaError(ERROR_CODES.VALIDATION_FAILED, { safeDetail: 'startup task has no run' })
    }
    const conversation = this.deps.conversations.create(
      this.deps.profileId,
      `${task.name} · ${run.dataDate}`,
      null,
    )
    this.deps.conversations.appendMessage({
      conversationId: conversation.id,
      role: 'assistant',
      content: followUpMessage(task, run),
    })
    return { conversationId: conversation.id }
  }

  private async run(task: StartupTask): Promise<void> {
    this.running.add(task.id)
    this.changed()
    const started = Date.now()
    try {
      const results = await Promise.all(
        task.feedUrls.map((url) =>
          fetchFeed(url, { fetch: this.deps.fetch, policy: this.deps.urlPolicy() }),
        ),
      )
      const entries: FeedEntry[] = []
      const feedErrors = []
      for (const result of results) {
        if (result.ok) entries.push(...result.entries)
        else feedErrors.push(result.error)
      }
      const status: StartupTaskRun['status'] =
        feedErrors.length === 0 ? 'ok' : feedErrors.length === results.length ? 'failed' : 'partial'

      const selection = selectEntries(entries, {
        now: this.now(),
        timeZoneOffsetMinutes: this.offsetMinutes(),
      })
      const summary = await summarizeStartupTask(
        task.instructions,
        selection.entries,
        this.deps.summary,
      )

      this.deps.repository.saveRun({
        taskId: task.id,
        status,
        dataDate: selection.dataDate,
        finishedAt: this.now().toISOString(),
        summary: summary.text,
        summaryStatus: summary.status,
        entries: selection.entries.map(({ title, link, source, publishedAt }) => ({
          title,
          link,
          source,
          publishedAt,
        })),
        truncatedCount: selection.truncatedCount,
        feedErrors,
      })
      // Chỉ số đếm: không URL, không tiêu đề, không tóm tắt (spec `startup-tasks`).
      this.deps.logger.info('startup-task-run', {
        taskId: task.id,
        status,
        feedCount: results.length,
        failedFeedCount: feedErrors.length,
        entryCount: selection.entries.length,
        truncatedCount: selection.truncatedCount,
        summaryStatus: summary.status,
        durationMs: Date.now() - started,
      })
    } catch (error) {
      // Ví dụ: công việc bị xoá giữa lượt chạy nên không lưu được kết quả.
      this.deps.logger.warn('startup-task-run-failed', {
        taskId: task.id,
        errorCode: NexaError.wrap(error).code,
      })
    } finally {
      this.running.delete(task.id)
      this.changed()
    }
  }

  private view(task: StartupTask): StartupTaskView {
    return { task, run: this.deps.repository.getRun(task.id), running: this.running.has(task.id) }
  }

  private requireEnabled(): void {
    if (!this.deps.enabled()) {
      throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
        safeDetail: 'startup tasks are disabled by settings or org policy',
      })
    }
  }

  /** Không phân biệt "không tồn tại" và "của profile khác". */
  private requireOwned(id: string): StartupTask {
    const task = this.deps.repository.get(id)
    if (task === null || task.profileId !== this.deps.profileId) {
      throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
        safeDetail: 'startup task not found for current profile',
      })
    }
    return task
  }

  private changed(): void {
    try {
      this.deps.onChanged?.()
    } catch {
      // Cửa sổ có thể đã đóng; mất một thông báo làm mới không phải lỗi của lượt chạy.
    }
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  private offsetMinutes(): number {
    if (this.deps.timeZoneOffsetMinutes !== undefined) return this.deps.timeZoneOffsetMinutes()
    // `getTimezoneOffset` trả số phút UTC-so-với-địa-phương (VN = -420), nên phải đảo dấu.
    return -this.now().getTimezoneOffset()
  }
}

export function followUpMessage(task: StartupTask, run: StartupTaskRun): string {
  const lines = [`**${task.name}** — dữ liệu ngày ${run.dataDate}`, '']
  lines.push(run.summary ?? '_Chưa có đoạn tóm tắt cho lượt này._', '')
  if (run.entries.length > 0) {
    lines.push('**Các bài đã tổng hợp:**')
    for (const entry of run.entries) {
      lines.push(`- [${entry.title.replace(/[[\]]/g, '')}](${entry.link}) (${entry.source})`)
    }
  }
  lines.push('', 'Bạn muốn tìm hiểu thêm điều gì?')
  return lines.join('\n')
}
