import { useCallback, useEffect, useState } from 'react'
import type { LearningPathSummary } from '@nexa/shared-types/renderer'
import { api } from '../bridge.js'
import { EmptyState, InlineError, LoadingSkeleton } from './StateBlocks.js'
import type { Toast } from './Toasts.js'
import { UiIcon } from './UiIcon.js'
import { editorOpen, showEditorToggle } from './editor-disclosure-ui.js'
import { LearningPathView } from './LearningPathView.js'
import { LearningReviewSession } from './LearningReviewSession.js'
import { DATA_SCOPE_LABELS, progressFacts, validatePathFields } from './learning-ui.js'

/**
 * Không gian Tự học (openspec `add-learning-space`): danh sách lộ trình theo kiểu list-first,
 * chi tiết một lộ trình, và phiên ôn. Màn hình mở thẳng phiên ôn khi `startInReview` (từ Hôm nay).
 */
export function LearningView(props: {
  baEnabled: boolean
  startInReview: boolean
  onReviewStarted: () => void
  onError: (error: unknown, fallback: string) => void
  onToast: (toast: Omit<Toast, 'id'>) => void
}): React.JSX.Element {
  const { onError, startInReview, onReviewStarted } = props
  const [paths, setPaths] = useState<LearningPathSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [review, setReview] = useState<{ pathId?: string } | null>(null)
  const [editorRequested, setEditorRequested] = useState(false)
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)

  const reload = useCallback(async () => {
    setPaths(await api.learning.list(true))
    setLoadError(false)
  }, [])

  useEffect(() => {
    void reload()
      .catch((error: unknown) => {
        setLoadError(true)
        onError(error, 'Không tải được danh sách lộ trình.')
      })
      .finally(() => setLoading(false))
  }, [reload, onError])

  useEffect(() => {
    if (!startInReview) return
    setReview({})
    onReviewStarted()
  }, [startInReview, onReviewStarted])

  const active = paths.filter((path) => !path.archived)
  const archived = paths.filter((path) => path.archived)
  const dueTotal = active.reduce((sum, path) => sum + path.progress.cardsDue, 0)
  const disclosure = { listEmpty: active.length === 0, loading: loading || loadError }
  const formOpen = editorOpen({ ...disclosure, requested: editorRequested, editing: false })
  const validation = validatePathFields(title, goal)

  if (review !== null) {
    return (
      <LearningReviewSession
        {...(review.pathId !== undefined ? { pathId: review.pathId } : {})}
        onClose={() => {
          setReview(null)
          void reload().catch((error: unknown) => onError(error, 'Không tải lại được lộ trình.'))
        }}
        onError={onError}
      />
    )
  }

  if (openId !== null) {
    return (
      <LearningPathView
        pathId={openId}
        baEnabled={props.baEnabled}
        onBack={() => {
          setOpenId(null)
          void reload().catch((error: unknown) => onError(error, 'Không tải lại được lộ trình.'))
        }}
        onReview={(pathId) => setReview({ pathId })}
        onError={onError}
        onToast={props.onToast}
      />
    )
  }

  const create = async (): Promise<void> => {
    setTouched(true)
    if (validation !== null) return
    setSaving(true)
    try {
      const created = await api.learning.create(title.trim(), goal.trim())
      setTitle('')
      setGoal('')
      setTouched(false)
      setEditorRequested(false)
      setOpenId(created.id)
    } catch (error) {
      onError(error, 'Không tạo được lộ trình.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="goals-page">
      <header className="goals-header">
        <div>
          <p className="today-eyebrow">Nâng cấp bản thân</p>
          <h1>Tự học</h1>
          <p className="muted">
            Tạo lộ trình từ chủ đề, tài liệu hoặc kiến thức nội bộ. Nexa soạn bài và thẻ ôn để bạn
            duyệt trước khi lưu; lịch ôn giãn cách do chính bạn tự chấm.
          </p>
        </div>
        <div className="goals-header-side">
          <div className="goal-stats" aria-label="Thống kê tự học">
            <span className="tag">{String(active.length)} lộ trình</span>
            <span className="tag">{String(dueTotal)} thẻ đến hạn</span>
          </div>
          {dueTotal > 0 && (
            <button type="button" className="btn btn-primary" onClick={() => setReview({})}>
              Ôn tập ngay
            </button>
          )}
          {showEditorToggle(disclosure) && (
            <button
              type="button"
              className="btn"
              aria-expanded={formOpen}
              aria-controls="learning-editor"
              onClick={() => setEditorRequested((open) => !open)}
            >
              Tạo lộ trình
            </button>
          )}
        </div>
      </header>

      {formOpen && (
        <section id="learning-editor" className="panel goal-editor" aria-labelledby="learning-new">
          <h2 id="learning-new">Lộ trình mới</h2>
          <div className="goal-form">
            <label className="field goal-form-full">
              <span>Tên lộ trình</span>
              <input
                className="input"
                value={title}
                maxLength={120}
                placeholder="Ví dụ: Kiến trúc event-driven"
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label className="field goal-form-full">
              <span>Mục tiêu (không bắt buộc)</span>
              <textarea
                className="input"
                rows={2}
                value={goal}
                placeholder="Bạn muốn làm được gì sau khi học xong?"
                onChange={(event) => setGoal(event.target.value)}
              />
            </label>
            {touched && validation !== null && (
              <p className="error-inline goal-form-full">{validation}</p>
            )}
            <div className="actions goal-form-full">
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={() => void create()}
              >
                Tạo và thêm nguồn
              </button>
            </div>
          </div>
        </section>
      )}

      {loading ? (
        <LoadingSkeleton label="Đang tải lộ trình" variant="cards" />
      ) : loadError ? (
        <InlineError
          title="Không tải được danh sách lộ trình"
          onRetry={() => {
            setLoading(true)
            void reload()
              .catch((error: unknown) => {
                setLoadError(true)
                onError(error, 'Không tải được danh sách lộ trình.')
              })
              .finally(() => setLoading(false))
          }}
        />
      ) : paths.length === 0 ? (
        <EmptyState title="Chưa có lộ trình nào">
          Đặt tên một chủ đề bạn muốn học ở trên, rồi thêm nguồn để Nexa soạn bài.
        </EmptyState>
      ) : (
        <>
          <PathList title="Đang học" paths={active} onOpen={setOpenId} />
          {archived.length > 0 && (
            <PathList title="Đã lưu trữ" paths={archived} onOpen={setOpenId} />
          )}
        </>
      )}
    </div>
  )
}

function PathList(props: {
  title: string
  paths: readonly LearningPathSummary[]
  onOpen: (id: string) => void
}): React.JSX.Element {
  return (
    <section className="panel goal-section">
      <h2>{props.title}</h2>
      {props.paths.length === 0 ? (
        <p className="muted">Không có lộ trình nào.</p>
      ) : (
        <ul className="goal-list" aria-label={props.title}>
          {props.paths.map((path) => (
            <li key={path.id} className="goal-card">
              <div className="goal-card-head">
                <div className="goal-title-wrap">
                  <h3 className="agent-title">
                    <UiIcon name="book" />
                    {path.title}
                  </h3>
                  {path.goal !== '' && <p className="muted small">{path.goal}</p>}
                </div>
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn-small"
                    aria-label={`Mở lộ trình ${path.title}`}
                    onClick={() => props.onOpen(path.id)}
                  >
                    Mở
                  </button>
                </div>
              </div>
              <div className="learning-facts">
                {progressFacts(path.progress).map((fact) => (
                  <span key={fact} className="tag">
                    {fact}
                  </span>
                ))}
                {path.dataScope === 'internal_only' && (
                  <span className="tag">{DATA_SCOPE_LABELS.internal_only}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
