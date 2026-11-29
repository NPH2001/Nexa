import {
  STARTUP_TASK_FEEDS_MAX,
  STARTUP_TASK_INSTRUCTIONS_MAX,
  STARTUP_TASK_NAME_MAX,
} from '@nexa/shared-types/renderer'
import type {
  StartupFeedErrorCode,
  StartupTask,
  StartupTaskSaveResult,
  StartupTaskView,
} from '@nexa/shared-types/renderer'

/**
 * Logic hiển thị của Công việc tự động (openspec `add-startup-tasks`). Thuần, không DOM.
 */

export const STARTUP_NAME_LIMIT = STARTUP_TASK_NAME_MAX
export const STARTUP_INSTRUCTIONS_LIMIT = STARTUP_TASK_INSTRUCTIONS_MAX
export const STARTUP_FEEDS_LIMIT = STARTUP_TASK_FEEDS_MAX

export interface StartupTaskDraft {
  readonly name: string
  readonly instructions: string
  /** Một URL mỗi dòng. */
  readonly feedText: string
  readonly enabled: boolean
}

export function emptyStartupTaskDraft(): StartupTaskDraft {
  return { name: '', instructions: '', feedText: '', enabled: true }
}

export function startupTaskToDraft(task: StartupTask): StartupTaskDraft {
  return {
    name: task.name,
    instructions: task.instructions,
    feedText: task.feedUrls.join('\n'),
    enabled: task.enabled,
  }
}

export function draftFeedUrls(draft: StartupTaskDraft): string[] {
  return draft.feedText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

export function draftToStartupPayload(draft: StartupTaskDraft): {
  name: string
  instructions: string
  feedUrls: string[]
  enabled: boolean
} {
  return {
    name: draft.name.trim(),
    instructions: draft.instructions.trim(),
    feedUrls: draftFeedUrls(draft),
    enabled: draft.enabled,
  }
}

export function validateStartupTaskDraft(draft: StartupTaskDraft): string | null {
  if (draft.name.trim() === '') return 'Cần đặt tên cho công việc.'
  const feeds = draftFeedUrls(draft)
  if (feeds.length === 0) return 'Cần ít nhất một địa chỉ feed RSS/Atom.'
  if (feeds.length > STARTUP_TASK_FEEDS_MAX) {
    return `Tối đa ${String(STARTUP_TASK_FEEDS_MAX)} feed cho một công việc.`
  }
  return null
}

const INVALID_FEED_REASONS = {
  invalid_url: 'chỉ chấp nhận địa chỉ https:// đầy đủ, không nhúng tài khoản',
  domain_not_allowed: 'tên miền không nằm trong danh sách tổ chức cho phép',
} as const

/** Câu báo lỗi chỉ đúng feed nào sai, theo đúng chuỗi người dùng đã gõ. */
export function describeInvalidFeeds(
  result: Extract<StartupTaskSaveResult, { ok: false }>,
  feedUrls: readonly string[],
): string {
  const lines = result.invalidFeeds.map(
    ({ index, reason }) =>
      `${feedUrls[index] ?? `Feed ${String(index + 1)}`}: ${INVALID_FEED_REASONS[reason]}`,
  )
  return `Chưa lưu. ${lines.join('; ')}.`
}

export const FEED_ERROR_LABELS: Record<StartupFeedErrorCode, string> = {
  blocked_url: 'địa chỉ bị chặn bởi chính sách',
  timeout: 'hết thời gian chờ',
  http_error: 'máy chủ trả lỗi',
  too_large: 'feed quá lớn',
  invalid_feed: 'không phải feed RSS/Atom hợp lệ',
  network: 'không kết nối được',
}

export type StartupCardState =
  | { readonly kind: 'running' }
  | { readonly kind: 'never' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'ready' }

export function startupCardState(view: StartupTaskView): StartupCardState {
  if (view.running) return { kind: 'running' }
  if (view.run === null) return { kind: 'never' }
  if (view.run.status === 'failed') return { kind: 'failed' }
  if (view.run.entries.length === 0) return { kind: 'empty' }
  return { kind: 'ready' }
}

export function describeFeedErrors(view: StartupTaskView): string[] {
  return (view.run?.feedErrors ?? []).map((error) => {
    const status = error.httpStatus === null ? '' : ` (${String(error.httpStatus)})`
    return `Không tải được ${error.host}: ${FEED_ERROR_LABELS[error.code]}${status}`
  })
}

/** `YYYY-MM-DD` → `28/11/2026`, không đi qua `Date` để khỏi lệch múi giờ. */
export function formatDataDate(localDate: string): string {
  const [year, month, day] = localDate.split('-')
  return year === undefined || month === undefined || day === undefined
    ? localDate
    : `${day}/${month}/${year}`
}

/** Thẻ Hôm nay chỉ dành cho công việc đang bật. */
export function visibleStartupTasks(views: readonly StartupTaskView[]): StartupTaskView[] {
  return views.filter((view) => view.task.enabled)
}
