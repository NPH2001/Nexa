import { useCallback, useEffect, useState } from 'react'
import type { StartupTaskView } from '@nexa/shared-types/renderer'
import { api, events } from '../bridge.js'
import { MarkdownText } from './MarkdownText.js'
import { InlineError } from './StateBlocks.js'
import {
  describeFeedErrors,
  formatDataDate,
  startupCardState,
  visibleStartupTasks,
} from './startup-task-ui.js'

/**
 * Thẻ kết quả Công việc tự động trên Hôm nay, đứng sau bản tin (openspec `add-startup-tasks`).
 *
 * Chỉ render khi cờ đang bật; danh sách bài là danh sách code đã chọn, link mở bằng trình duyệt
 * ngoài qua `setWindowOpenHandler` của main.
 */
export function StartupTaskCards(props: {
  onOpenNewConversation: (conversationId: string) => void
  onError: (error: unknown, fallback: string) => void
}): React.JSX.Element | null {
  const { onError } = props
  const [views, setViews] = useState<StartupTaskView[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    try {
      setViews(await api.startupTasks.list())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => events.onStartupTasksChanged(() => void load()), [load])

  const runNow = (id: string): void => {
    void (async () => {
      setBusy(`run:${id}`)
      try {
        await api.startupTasks.runNow(id)
        await load()
      } catch (error) {
        onError(error, 'Không chạy lại được công việc.')
      } finally {
        setBusy(null)
      }
    })()
  }

  const followUp = (id: string): void => {
    void (async () => {
      setBusy(`ask:${id}`)
      try {
        const { conversationId } = await api.startupTasks.followUp(id)
        props.onOpenNewConversation(conversationId)
      } catch (error) {
        onError(error, 'Không mở được hội thoại hỏi tiếp.')
      } finally {
        setBusy(null)
      }
    })()
  }

  if (failed) {
    return (
      <section className="today-card" aria-label="Công việc tự động">
        <InlineError title="Không tải được công việc tự động." onRetry={() => void load()} />
      </section>
    )
  }
  if (views === null) return null
  const visible = visibleStartupTasks(views)
  if (visible.length === 0) return null

  return (
    <>
      {visible.map((view) => {
        const state = startupCardState(view)
        const titleId = `startup-card-${view.task.id}`
        const run = view.run
        const errors = describeFeedErrors(view)
        return (
          <section
            key={view.task.id}
            className="today-card today-briefing"
            aria-labelledby={titleId}
          >
            <div className="today-card-head">
              <div>
                <p className="today-kicker">Công việc tự động</p>
                <h2 id={titleId}>{view.task.name}</h2>
              </div>
              <div className="today-card-tools">
                {run !== null && (
                  <span className="muted small">Tin ngày {formatDataDate(run.dataDate)}</span>
                )}
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={busy !== null || state.kind === 'running'}
                  onClick={() => runNow(view.task.id)}
                >
                  {state.kind === 'running' ? 'Đang tổng hợp…' : 'Chạy lại'}
                </button>
                {run !== null && run.entries.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-small btn-primary"
                    disabled={busy !== null}
                    onClick={() => followUp(view.task.id)}
                  >
                    Hỏi tiếp
                  </button>
                )}
              </div>
            </div>

            {state.kind === 'running' && (
              <p className="muted" role="status">
                Đang tải feed và tổng hợp tin…
              </p>
            )}
            {state.kind === 'never' && (
              <p className="muted">Chưa chạy lần nào. Bấm “Chạy lại” để chạy ngay.</p>
            )}
            {state.kind === 'empty' && <p className="muted">Hôm qua các nguồn không có bài mới.</p>}
            {state.kind === 'failed' && (
              <p className="today-briefing-notice notice-warning" role="alert">
                Không tải được nguồn nào, nên chưa có tin để tổng hợp.
              </p>
            )}

            {errors.map((line) => (
              <p key={line} className="today-briefing-notice notice-warning">
                {line}
              </p>
            ))}

            {state.kind === 'ready' && run !== null && (
              <>
                {run.summary !== null ? (
                  <div className="today-briefing-summary">
                    <MarkdownText text={run.summary} />
                  </div>
                ) : (
                  <p className="muted small">
                    Chưa có đoạn tóm tắt (chưa cấu hình model hoặc model không phản hồi). Danh sách
                    bài vẫn đầy đủ bên dưới.
                  </p>
                )}
                <details className="today-briefing-group">
                  <summary>
                    {String(run.entries.length)} bài đã tổng hợp
                    {run.truncatedCount > 0
                      ? ` · còn ${String(run.truncatedCount)} bài không đưa vào`
                      : ''}
                  </summary>
                  <ul className="today-briefing-list" aria-label={`Bài của ${view.task.name}`}>
                    {run.entries.map((entry) => (
                      <li key={entry.link} className="today-briefing-item">
                        <span className="today-briefing-copy">
                          <a className="link" href={entry.link} target="_blank" rel="noreferrer">
                            {entry.title}
                          </a>
                          <span className="muted small">{entry.source}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              </>
            )}
          </section>
        )
      })}
    </>
  )
}
