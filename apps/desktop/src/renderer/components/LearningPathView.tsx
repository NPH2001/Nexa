import { useCallback, useEffect, useState } from 'react'
import type {
  BaKnowledgeView,
  LearningDraft,
  LearningPathDetail,
  LearningSourceKind,
} from '@nexa/shared-types/renderer'
import { api, type LearningSourcePayload } from '../bridge.js'
import { DestructiveActionDialog } from './DestructiveActionDialog.js'
import { InlineError, LoadingSkeleton } from './StateBlocks.js'
import type { Toast } from './Toasts.js'
import { UiIcon } from './UiIcon.js'
import { LearningDraftReview } from './LearningDraftReview.js'
import {
  DATA_SCOPE_LABELS,
  SOURCE_KIND_LABELS,
  UNVERIFIED_LABEL,
  progressFacts,
  sourceRejectionMessage,
} from './learning-ui.js'

/** Chi tiết một lộ trình: nguồn, soạn bài (bản nháp), bài học và lối vào phiên ôn. */
export function LearningPathView(props: {
  pathId: string
  baEnabled: boolean
  onBack: () => void
  onReview: (pathId: string) => void
  onError: (error: unknown, fallback: string) => void
  onToast: (toast: Omit<Toast, 'id'>) => void
}): React.JSX.Element {
  const { pathId, onError, onToast } = props
  const [path, setPath] = useState<LearningPathDetail | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [draft, setDraft] = useState<LearningDraft | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [openLesson, setOpenLesson] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setPath(await api.learning.get(pathId))
    setLoadError(false)
  }, [pathId])

  useEffect(() => {
    void reload().catch((error: unknown) => {
      setLoadError(true)
      onError(error, 'Không tải được lộ trình.')
    })
  }, [reload, onError])

  const run = async (key: string, action: () => Promise<void>, fallback: string) => {
    setBusy(key)
    try {
      await action()
    } catch (error) {
      onError(error, fallback)
    } finally {
      setBusy(null)
    }
  }

  if (loadError) {
    return (
      <div className="goals-page">
        <InlineError title="Không tải được lộ trình" onRetry={() => void reload()} />
      </div>
    )
  }
  if (path === null) {
    return (
      <div className="goals-page">
        <LoadingSkeleton label="Đang tải lộ trình" variant="cards" />
      </div>
    )
  }

  if (draft !== null) {
    return (
      <LearningDraftReview
        path={path}
        draft={draft}
        onCancel={() => setDraft(null)}
        onSaved={(saved) => {
          setPath(saved)
          setDraft(null)
          onToast({ kind: 'success', title: 'Đã lưu lộ trình.' })
        }}
        onError={onError}
      />
    )
  }

  const unavailable = path.sources.some((source) => !source.available)
  const sourceIndex = new Map(path.sources.map((source) => [source.id, source.label]))

  return (
    <div className="goals-page">
      <header className="goals-header">
        <div>
          <button type="button" className="btn btn-small" onClick={props.onBack}>
            <UiIcon name="arrowLeft" />
            Tất cả lộ trình
          </button>
          <h1>{path.title}</h1>
          {path.goal !== '' && <p className="muted">{path.goal}</p>}
          <div className="learning-facts">
            {progressFacts(path.progress).map((fact) => (
              <span key={fact} className="tag">
                {fact}
              </span>
            ))}
            <span className="tag" title="Phạm vi model được soạn bài cho lộ trình này">
              {DATA_SCOPE_LABELS[path.dataScope]}
            </span>
          </div>
        </div>
        <div className="goals-header-side learning-header-actions">
          {path.progress.cardsDue > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => props.onReview(path.id)}
            >
              Ôn {String(path.progress.cardsDue)} thẻ
            </button>
          )}
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() =>
              void run(
                'archive',
                async () => setPath(await api.learning.setArchived(path.id, !path.archived)),
                'Không cập nhật được lộ trình.',
              )
            }
          >
            {path.archived ? 'Khôi phục' : 'Lưu trữ'}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy !== null}
            onClick={() => setConfirmDelete(true)}
          >
            Xoá
          </button>
        </div>
      </header>

      <section className="panel goal-section" aria-labelledby="learning-sources">
        <h2 id="learning-sources">Nguồn học</h2>
        {path.sources.length === 0 ? (
          <p className="muted">Chưa có nguồn. Thêm ít nhất một chủ đề hoặc tài liệu.</p>
        ) : (
          <ul className="learning-sources" aria-label="Danh sách nguồn">
            {path.sources.map((source) => (
              <li key={source.id} className="learning-source">
                <span className="tag">{SOURCE_KIND_LABELS[source.kind]}</span>
                <span className="learning-source-label">{source.label}</span>
                {source.truncated && <span className="tag tag-warning">Đã cắt bớt</span>}
                {!source.available && (
                  <span className="tag tag-warning">Cần chọn lại file để soạn</span>
                )}
                <button
                  type="button"
                  className="btn btn-small"
                  aria-label={`Bỏ nguồn ${source.label}`}
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      `remove:${source.id}`,
                      async () => setPath(await api.learning.removeSource(path.id, source.id)),
                      'Không bỏ được nguồn.',
                    )
                  }
                >
                  Bỏ
                </button>
              </li>
            ))}
          </ul>
        )}
        <SourceAdder
          pathId={path.id}
          baEnabled={props.baEnabled}
          disabled={busy !== null}
          onAdded={() => void reload()}
          onError={onError}
        />
        <div className="actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null || path.sources.length === 0 || unavailable}
            onClick={() =>
              void run(
                'generate',
                async () => setDraft(await api.learning.generate(path.id)),
                'Không soạn được lộ trình.',
              )
            }
          >
            {busy === 'generate'
              ? 'Đang soạn…'
              : path.lessons.length > 0
                ? 'Soạn lại'
                : 'Soạn lộ trình'}
          </button>
          <span className="muted small">
            Kết quả là bản nháp — chưa lưu gì cho tới khi bạn duyệt.
          </span>
        </div>
      </section>

      {path.lessons.length > 0 && (
        <section className="panel goal-section" aria-labelledby="learning-lessons">
          <h2 id="learning-lessons">Bài học</h2>
          <ol className="learning-lessons">
            {path.lessons.map((lesson) => (
              <li key={lesson.id} className="goal-card">
                <div className="goal-card-head">
                  <div className="goal-title-wrap">
                    <h3>{lesson.title}</h3>
                    {lesson.unverified ? (
                      <span className="tag tag-warning">{UNVERIFIED_LABEL}</span>
                    ) : (
                      <p className="muted small">
                        Nguồn:{' '}
                        {lesson.sourceIds.map((id) => sourceIndex.get(id) ?? 'đã bỏ').join(', ')}
                      </p>
                    )}
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-expanded={openLesson === lesson.id}
                      onClick={() => setOpenLesson(openLesson === lesson.id ? null : lesson.id)}
                    >
                      {openLesson === lesson.id ? 'Thu gọn' : 'Đọc'}
                    </button>
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={lesson.completedAt !== null}
                        disabled={busy !== null}
                        onChange={(event) =>
                          void run(
                            `lesson:${lesson.id}`,
                            async () =>
                              setPath(
                                await api.learning.completeLesson(lesson.id, event.target.checked),
                              ),
                            'Không cập nhật được bài học.',
                          )
                        }
                      />
                      <span>Đã học</span>
                    </label>
                  </div>
                </div>
                {openLesson === lesson.id && (
                  <div className="learning-lesson-body">
                    <p>{lesson.body}</p>
                    {lesson.keyPoints.length > 0 && (
                      <ul>
                        {lesson.keyPoints.map((point) => (
                          <li key={point}>{point}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {confirmDelete && (
        <DestructiveActionDialog
          title="Xoá lộ trình?"
          description={`“${path.title}” cùng nguồn, bài học và thẻ ôn sẽ bị xoá khỏi máy này.`}
          confirmLabel="Xoá lộ trình"
          busy={busy === 'delete'}
          onConfirm={() =>
            void run(
              'delete',
              async () => {
                await api.learning.delete(path.id)
                props.onBack()
              },
              'Không xoá được lộ trình.',
            )
          }
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </div>
  )
}

type AdderKind = LearningSourceKind | 'paste'

/** Thêm nguồn. Renderer chỉ gửi tham chiếu; main tự đọc wiki và tri thức BA. */
function SourceAdder(props: {
  pathId: string
  baEnabled: boolean
  disabled: boolean
  onAdded: () => void
  onError: (error: unknown, fallback: string) => void
}): React.JSX.Element {
  const [kind, setKind] = useState<AdderKind>('topic')
  const [value, setValue] = useState('')
  const [label, setLabel] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [knowledge, setKnowledge] = useState<BaKnowledgeView[]>([])

  useEffect(() => {
    if (kind !== 'ba_knowledge' || !props.baEnabled) return
    void api.ba.knowledge
      .list({ status: 'confirmed' })
      .then(setKnowledge)
      .catch((error: unknown) => props.onError(error, 'Không tải được tri thức nghiệp vụ.'))
  }, [kind, props])

  const submit = async (payload: LearningSourcePayload): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      const result = await api.learning.addSource(payload)
      if (!result.ok) {
        setMessage(sourceRejectionMessage(result.reason))
        return
      }
      setValue('')
      setLabel('')
      props.onAdded()
    } catch (error) {
      props.onError(error, 'Không thêm được nguồn.')
    } finally {
      setBusy(false)
    }
  }

  const pickFile = async (): Promise<void> => {
    const [file] = await api.files.pick('text')
    if (file === undefined) return
    await submit({ pathId: props.pathId, kind: 'document', fileToken: file.token })
  }

  const add = (): void => {
    const text = value.trim()
    if (kind === 'document') {
      void pickFile().catch((error: unknown) => props.onError(error, 'Không đọc được file.'))
      return
    }
    if (text === '') return
    switch (kind) {
      case 'topic':
        void submit({ pathId: props.pathId, kind: 'topic', topic: text })
        return
      case 'paste':
        if (label.trim() === '') {
          setMessage('Đặt tên cho đoạn văn bản dán vào.')
          return
        }
        void submit({ pathId: props.pathId, kind: 'document', text, label: label.trim() })
        return
      case 'wiki_page':
        void submit({ pathId: props.pathId, kind: 'wiki_page', reference: text })
        return
      case 'ba_knowledge':
        void submit({ pathId: props.pathId, kind: 'ba_knowledge', knowledgeId: text })
        return
    }
  }

  const kinds: { kind: AdderKind; label: string }[] = [
    { kind: 'topic', label: 'Chủ đề' },
    { kind: 'document', label: 'Chọn file' },
    { kind: 'paste', label: 'Dán văn bản' },
    { kind: 'wiki_page', label: 'Trang wiki' },
    ...(props.baEnabled ? [{ kind: 'ba_knowledge' as const, label: 'Tri thức nghiệp vụ' }] : []),
  ]
  const disabled = props.disabled || busy

  return (
    <div className="learning-adder">
      <div className="learning-adder-kinds" role="radiogroup" aria-label="Loại nguồn">
        {kinds.map((option) => (
          <button
            key={option.kind}
            type="button"
            role="radio"
            aria-checked={kind === option.kind}
            className={`btn btn-small ${kind === option.kind ? 'btn-active' : ''}`}
            onClick={() => {
              setKind(option.kind)
              setValue('')
              setMessage(null)
            }}
          >
            {option.label}
          </button>
        ))}
      </div>

      {kind === 'topic' && (
        <label className="field">
          <span>Chủ đề muốn học</span>
          <input
            className="input"
            value={value}
            maxLength={500}
            placeholder="Ví dụ: Kiến trúc event-driven"
            onChange={(event) => setValue(event.target.value)}
          />
          <span className="muted small">
            Đừng dán nội dung nội bộ vào đây — thêm nó làm nguồn tài liệu hoặc wiki để được bảo vệ
            đúng phạm vi.
          </span>
        </label>
      )}
      {kind === 'paste' && (
        <>
          <label className="field">
            <span>Tên nguồn</span>
            <input
              className="input"
              value={label}
              maxLength={200}
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Văn bản</span>
            <textarea
              className="input"
              rows={5}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
        </>
      )}
      {kind === 'wiki_page' && (
        <label className="field">
          <span>URL hoặc id trang Confluence/XWiki</span>
          <input
            className="input"
            value={value}
            placeholder="https://wiki.cong-ty.vn/spaces/OPS/pages/12345"
            onChange={(event) => setValue(event.target.value)}
          />
          <span className="muted small">
            Lộ trình có nguồn nội bộ chỉ được soạn bằng model nội bộ của tổ chức.
          </span>
        </label>
      )}
      {kind === 'ba_knowledge' && (
        <label className="field">
          <span>Mục tri thức đã xác nhận</span>
          <select
            className="input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          >
            <option value="">— Chọn —</option>
            {knowledge.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
      )}

      {message !== null && (
        <p className="error-inline" role="alert">
          {message}
        </p>
      )}
      <div className="actions">
        <button type="button" className="btn" disabled={disabled} onClick={add}>
          <UiIcon name="plus" />
          {kind === 'document' ? 'Chọn file…' : 'Thêm nguồn'}
        </button>
      </div>
    </div>
  )
}
