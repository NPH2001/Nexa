import { useCallback, useEffect, useRef, useState } from 'react'
import { STARTUP_TASKS_PER_PROFILE_MAX } from '@nexa/shared-types/renderer'
import type { AppSettings, StartupTaskView } from '@nexa/shared-types/renderer'
import { api, events } from '../bridge.js'
import { commitThenRefresh } from '../committed-mutation.js'
import { DestructiveActionDialog } from './DestructiveActionDialog.js'
import { InlineError, LoadingSkeleton } from './StateBlocks.js'
import type { Toast } from './Toasts.js'
import { editorOpen, showEditorToggle } from './editor-disclosure-ui.js'
import { useFocusAfterSave } from './useFocusAfterSave.js'
import {
  STARTUP_FEEDS_LIMIT,
  STARTUP_INSTRUCTIONS_LIMIT,
  STARTUP_NAME_LIMIT,
  describeInvalidFeeds,
  draftFeedUrls,
  draftToStartupPayload,
  emptyStartupTaskDraft,
  startupTaskToDraft,
  validateStartupTaskDraft,
  type StartupTaskDraft,
} from './startup-task-ui.js'

/**
 * Cài đặt → Công việc tự động (openspec `add-startup-tasks`).
 *
 * Công tắc tính năng luôn hiện ở đây để người dùng tìm thấy nó; danh sách và form chỉ hiện khi
 * cờ đã bật — main từ chối mọi channel `startupTask:*` khi cờ tắt.
 */
export function StartupTasksPanel(props: {
  settings: AppSettings
  lockedFeatures: readonly string[]
  onSettingsChanged: (settings: AppSettings) => void
  onError: (error: unknown, fallback: string) => void
  onToast: (toast: Omit<Toast, 'id'>) => void
}): React.JSX.Element {
  const enabled = props.settings.features.startupTasks
  const locked = props.lockedFeatures.includes('startupTasks')

  const toggleFeature = (next: boolean): void => {
    void (async () => {
      try {
        props.onSettingsChanged(
          await api.settings.update({ features: { startupTasks: next } as never }),
        )
      } catch (error) {
        props.onError(error, 'Không lưu được cài đặt.')
      }
    })()
  }

  return (
    <>
      <section className="panel">
        <h2>Công việc tự động</h2>
        <p className="muted">
          Mỗi sáng, lần đầu bạn mở Nexa, các công việc này tự tải tin từ những feed RSS/Atom bạn
          chọn, lọc bài đăng trong ngày hôm qua rồi tóm tắt lên màn Hôm nay. Mỗi công việc chạy tối
          đa một lần mỗi ngày; mở lại Nexa trong ngày sẽ hiện lại kết quả đã có.
        </p>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={enabled}
            disabled={locked}
            onChange={(event) => toggleFeature(event.target.checked)}
          />
          <span>
            Bật công việc tự động
            {locked && <span className="tag">bị khoá bởi chính sách tổ chức</span>}
          </span>
        </label>
        <p className="muted small">
          Khi bật, Nexa kết nối tới các trang tin bạn nhập. Nội dung bài được gửi tới model mặc định
          để tóm tắt.
        </p>
      </section>

      {enabled && <StartupTaskEditor onError={props.onError} onToast={props.onToast} />}
    </>
  )
}

function StartupTaskEditor(props: {
  onError: (error: unknown, fallback: string) => void
  onToast: (toast: Omit<Toast, 'id'>) => void
}): React.JSX.Element {
  const { onError, onToast } = props
  const [views, setViews] = useState<StartupTaskView[]>([])
  const [draft, setDraft] = useState<StartupTaskDraft>(() => emptyStartupTaskDraft())
  const [editingId, setEditingId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<StartupTaskView | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [editorRequested, setEditorRequested] = useState(false)
  const nameRef = useRef<HTMLInputElement | null>(null)
  const focusAfterSave = useFocusAfterSave(views)

  const validation = validateStartupTaskDraft(draft)
  const disclosure = { listEmpty: views.length === 0, loading: loading || loadError }
  const formOpen = editorOpen({
    ...disclosure,
    requested: editorRequested,
    editing: editingId !== null,
  })
  const atLimit = views.length >= STARTUP_TASKS_PER_PROFILE_MAX
  const showToggle = showEditorToggle(disclosure) && editingId === null && !atLimit

  const reload = useCallback(async (): Promise<void> => {
    setViews(await api.startupTasks.list())
    setLoadError(false)
  }, [])

  const initialLoad = useCallback((): void => {
    setLoading(true)
    void reload()
      .catch((error: unknown) => {
        setLoadError(true)
        onError(error, 'Không tải được công việc tự động.')
      })
      .finally(() => setLoading(false))
  }, [reload, onError])

  useEffect(initialLoad, [initialLoad])
  useEffect(
    () => events.onStartupTasksChanged(() => void reload().catch(() => undefined)),
    [reload],
  )

  useEffect(() => {
    if (editingId !== null || editorRequested) nameRef.current?.focus()
  }, [editingId, editorRequested])

  const resetForm = (): void => {
    setDraft(emptyStartupTaskDraft())
    setEditingId(null)
    setTouched(false)
    setSaveError(null)
  }

  const runMutation = <T,>(
    key: string,
    options: {
      commit: () => Promise<T>
      onCommitted: (result: T) => void
      committedToast: string
      failureMessage: string
    },
  ): void => {
    void (async () => {
      setBusy(key)
      try {
        await commitThenRefresh({
          commit: options.commit,
          onCommitted: (result) => {
            options.onCommitted(result)
            onToast({ kind: 'success', title: options.committedToast })
          },
          refresh: reload,
          onRefreshError: () =>
            onToast({
              kind: 'warning',
              title: `${options.committedToast} Nhưng chưa làm mới được danh sách.`,
            }),
        })
      } catch (error) {
        onError(error, options.failureMessage)
      } finally {
        setBusy(null)
      }
    })()
  }

  const save = (): void => {
    setTouched(true)
    if (validation !== null) return
    const payload = draftToStartupPayload(draft)
    const target = editingId
    void (async () => {
      setBusy('save')
      setSaveError(null)
      try {
        const result = await api.startupTasks.save(
          target === null ? payload : { ...payload, id: target },
        )
        if (!result.ok) {
          setSaveError(describeInvalidFeeds(result, payload.feedUrls))
          return
        }
        resetForm()
        setEditorRequested(false)
        onToast({
          kind: 'success',
          title: target === null ? 'Đã tạo công việc.' : 'Đã lưu công việc.',
        })
        focusAfterSave(`startup-task-${result.task.id}`)
        await reload().catch(() =>
          onToast({ kind: 'warning', title: 'Đã lưu, nhưng chưa làm mới được danh sách.' }),
        )
      } catch (error) {
        onError(error, target === null ? 'Không tạo được công việc.' : 'Không lưu được công việc.')
      } finally {
        setBusy(null)
      }
    })()
  }

  const runNow = (view: StartupTaskView): void =>
    runMutation(`run:${view.task.id}`, {
      commit: () => api.startupTasks.runNow(view.task.id),
      onCommitted: () => undefined,
      committedToast: 'Đã chạy xong. Kết quả ở màn Hôm nay.',
      failureMessage: 'Không chạy được công việc.',
    })

  const toggleEnabled = (view: StartupTaskView): void =>
    runMutation(`enable:${view.task.id}`, {
      commit: () => api.startupTasks.setEnabled(view.task.id, !view.task.enabled),
      onCommitted: () => undefined,
      committedToast: view.task.enabled ? 'Đã tạm dừng công việc.' : 'Đã bật lại công việc.',
      failureMessage: 'Không đổi được trạng thái công việc.',
    })

  const confirmDelete = (): void => {
    const target = deleteTarget
    if (target === null) return
    runMutation(`delete:${target.task.id}`, {
      commit: () => api.startupTasks.delete(target.task.id),
      onCommitted: () => {
        setDeleteTarget(null)
        if (editingId === target.task.id) resetForm()
      },
      committedToast: 'Đã xoá công việc.',
      failureMessage: 'Không xoá được công việc.',
    })
  }

  const feedCount = draftFeedUrls(draft).length
  const saving = busy === 'save'

  return (
    <>
      <section className="panel goal-section">
        <div className="goal-card-head">
          <h2>Danh sách công việc</h2>
          {showToggle && (
            <button
              type="button"
              className="btn btn-primary"
              aria-expanded={formOpen}
              aria-controls="startup-task-editor"
              onClick={() => setEditorRequested((open) => !open)}
            >
              Tạo công việc mới
            </button>
          )}
        </div>

        {loading ? (
          <LoadingSkeleton label="Đang tải công việc tự động" variant="cards" />
        ) : loadError ? (
          <InlineError title="Không tải được công việc tự động" onRetry={initialLoad} />
        ) : views.length === 0 ? (
          <p className="muted">Chưa có công việc nào. Tạo công việc đầu tiên bên dưới.</p>
        ) : (
          <ul className="goal-list" aria-label="Công việc tự động">
            {views.map((view) => (
              <li
                key={view.task.id}
                id={`startup-task-${view.task.id}`}
                tabIndex={-1}
                className="goal-card"
              >
                <div className="goal-card-head">
                  <div className="goal-title-wrap">
                    <h3>{view.task.name}</h3>
                    <p className="muted small">
                      {String(view.task.feedUrls.length)} feed
                      {view.task.enabled ? '' : ' · đang tạm dừng'}
                      {view.running ? ' · đang chạy…' : ''}
                    </p>
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy !== null || view.running}
                      onClick={() => runNow(view)}
                    >
                      {busy === `run:${view.task.id}` || view.running ? 'Đang chạy…' : 'Chạy thử'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy !== null}
                      onClick={() => {
                        setEditingId(view.task.id)
                        setTouched(false)
                        setSaveError(null)
                        setDraft(startupTaskToDraft(view.task))
                      }}
                    >
                      Sửa
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy !== null}
                      onClick={() => toggleEnabled(view)}
                    >
                      {view.task.enabled ? 'Tạm dừng' : 'Bật lại'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      disabled={busy !== null}
                      onClick={() => setDeleteTarget(view)}
                    >
                      Xoá
                    </button>
                  </div>
                </div>
                {view.task.instructions !== '' && (
                  <p className="goal-next">{view.task.instructions}</p>
                )}
              </li>
            ))}
          </ul>
        )}
        {atLimit && (
          <p className="muted small">
            Đã đủ {String(STARTUP_TASKS_PER_PROFILE_MAX)} công việc — xoá bớt để tạo thêm.
          </p>
        )}
      </section>

      {formOpen && (
        <section
          id="startup-task-editor"
          className="panel goal-editor"
          aria-labelledby="startup-task-editor-title"
        >
          <h2 id="startup-task-editor-title">
            {editingId === null ? 'Tạo công việc mới' : 'Sửa công việc'}
          </h2>
          <div className="goal-form">
            <label className="field goal-form-full">
              <span>
                Tên ({String(draft.name.length)}/{String(STARTUP_NAME_LIMIT)})
              </span>
              <input
                ref={nameRef}
                className="input"
                maxLength={STARTUP_NAME_LIMIT}
                value={draft.name}
                placeholder="Ví dụ: Tin AI nổi bật hôm qua"
                onBlur={() => setTouched(true)}
                onChange={(event) => setDraft((d) => ({ ...d, name: event.target.value }))}
              />
            </label>

            <label className="field goal-form-full">
              <span>
                Feed RSS/Atom — mỗi dòng một địa chỉ ({String(feedCount)}/
                {String(STARTUP_FEEDS_LIMIT)})
              </span>
              <textarea
                className="input"
                rows={4}
                spellCheck={false}
                value={draft.feedText}
                placeholder={'https://example.com/feed\nhttps://example.org/rss.xml'}
                onBlur={() => setTouched(true)}
                onChange={(event) => setDraft((d) => ({ ...d, feedText: event.target.value }))}
              />
            </label>

            <label className="field goal-form-full">
              <span>
                Hướng dẫn tóm tắt ({String(draft.instructions.length)}/
                {String(STARTUP_INSTRUCTIONS_LIMIT)})
              </span>
              <textarea
                className="input goal-next-action"
                rows={4}
                maxLength={STARTUP_INSTRUCTIONS_LIMIT}
                value={draft.instructions}
                placeholder="Ví dụ: Chỉ giữ tin về mô hình ngôn ngữ và AI tạo sinh, nhóm theo công ty."
                onChange={(event) => setDraft((d) => ({ ...d, instructions: event.target.value }))}
              />
              <span className="muted small">
                Hướng dẫn được thêm sau các nguyên tắc của Nexa. Model chỉ tóm tắt những bài Nexa đã
                lọc, không tự đi tìm thêm.
              </span>
            </label>

            {touched && validation !== null && (
              <p className="error-inline goal-form-full">{validation}</p>
            )}
            {saveError !== null && (
              <p className="error-inline goal-form-full" role="alert">
                {saveError}
              </p>
            )}
          </div>

          <div className="actions goal-form-full">
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || validation !== null}
              onClick={save}
            >
              {saving ? 'Đang lưu…' : editingId === null ? 'Tạo công việc' : 'Lưu thay đổi'}
            </button>
            {editingId !== null && (
              <button type="button" className="btn" disabled={saving} onClick={resetForm}>
                Huỷ sửa
              </button>
            )}
          </div>
        </section>
      )}

      {deleteTarget !== null && (
        <DestructiveActionDialog
          title="Xoá công việc?"
          description={`“${deleteTarget.task.name}” và kết quả đã lưu của nó sẽ bị xoá. Các hội thoại "Hỏi tiếp" đã tạo vẫn còn.`}
          confirmLabel="Xoá công việc"
          busy={busy === `delete:${deleteTarget.task.id}`}
          onConfirm={confirmDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </>
  )
}
