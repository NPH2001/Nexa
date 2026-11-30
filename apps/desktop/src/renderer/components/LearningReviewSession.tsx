import { useEffect, useState } from 'react'
import type { LearningDueCard } from '@nexa/shared-types/renderer'
import { api } from '../bridge.js'
import { EmptyState, InlineError, LoadingSkeleton } from './StateBlocks.js'
import { UiIcon } from './UiIcon.js'
import { GRADE_OPTIONS, advanceQueue } from './learning-ui.js'

/**
 * Phiên ôn (D6): hiện câu hỏi, người dùng tự lật đáp án và tự chấm. Model không chấm. Lịch ôn do
 * main tính bằng hàm thuần; "Quên" đưa thẻ về cuối hàng của phiên này.
 */
export function LearningReviewSession(props: {
  pathId?: string
  onClose: () => void
  onError: (error: unknown, fallback: string) => void
}): React.JSX.Element {
  const { pathId, onError } = props
  const [queue, setQueue] = useState<LearningDueCard[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [reviewed, setReviewed] = useState(0)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ question: string; answer: string } | null>(null)

  useEffect(() => {
    void api.learning
      .dueCards(pathId)
      .then(setQueue)
      .catch((error: unknown) => {
        setLoadError(true)
        onError(error, 'Không tải được thẻ ôn.')
      })
  }, [pathId, onError])

  const current = queue?.[0]

  const act = async (action: () => Promise<void>, fallback: string): Promise<void> => {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      onError(error, fallback)
    } finally {
      setBusy(false)
    }
  }

  const grade = (choice: (typeof GRADE_OPTIONS)[number]['grade']) =>
    void act(async () => {
      if (current === undefined || queue === null) return
      const card = await api.learning.review(current.card.id, choice)
      const next = advanceQueue(queue, choice)
      // Thẻ quay lại cuối hàng mang lịch mới, để lần chấm sau tính từ đúng trạng thái.
      if (choice === 'again') next[next.length - 1] = { ...current, card }
      setQueue(next)
      setReviewed((count) => count + 1)
      setRevealed(false)
    }, 'Không lưu được lần ôn.')

  const suspend = () =>
    void act(async () => {
      if (current === undefined || queue === null) return
      await api.learning.updateCard(current.card.id, { suspended: true })
      setQueue(queue.slice(1))
      setRevealed(false)
    }, 'Không tạm ngưng được thẻ.')

  const saveEdit = () =>
    void act(async () => {
      if (current === undefined || queue === null || editing === null) return
      const card = await api.learning.updateCard(current.card.id, editing)
      setQueue([{ ...current, card }, ...queue.slice(1)])
      setEditing(null)
    }, 'Không sửa được thẻ.')

  return (
    <div className="goals-page">
      <header className="goals-header">
        <div>
          <button type="button" className="btn btn-small" onClick={props.onClose}>
            <UiIcon name="arrowLeft" />
            Kết thúc phiên ôn
          </button>
          <h1>Ôn tập</h1>
        </div>
        <div className="goal-stats">
          <span className="tag">{String(reviewed)} lượt đã chấm</span>
          {queue !== null && <span className="tag">{String(queue.length)} thẻ còn lại</span>}
        </div>
      </header>

      {loadError ? (
        <InlineError title="Không tải được thẻ ôn" onRetry={props.onClose} retryLabel="Quay lại" />
      ) : queue === null ? (
        <LoadingSkeleton label="Đang tải thẻ ôn" variant="cards" />
      ) : current === undefined ? (
        <EmptyState
          title={reviewed > 0 ? 'Xong phiên ôn hôm nay' : 'Không có thẻ nào đến hạn'}
          action={{ label: 'Quay lại', onClick: props.onClose }}
        >
          {reviewed > 0
            ? `Bạn đã chấm ${String(reviewed)} lượt. Thẻ sẽ quay lại theo lịch ôn.`
            : 'Quay lại sau khi có thẻ đến hạn.'}
        </EmptyState>
      ) : (
        <section className="panel learning-card" aria-label="Thẻ ôn">
          <p className="muted small">{current.pathTitle}</p>
          {editing !== null ? (
            <>
              <label className="field">
                <span>Câu hỏi</span>
                <textarea
                  className="input"
                  rows={2}
                  value={editing.question}
                  onChange={(event) => setEditing({ ...editing, question: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Đáp án</span>
                <textarea
                  className="input"
                  rows={3}
                  value={editing.answer}
                  onChange={(event) => setEditing({ ...editing, answer: event.target.value })}
                />
              </label>
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || editing.question.trim() === '' || editing.answer.trim() === ''}
                  onClick={saveEdit}
                >
                  Lưu thẻ
                </button>
                <button type="button" className="btn" onClick={() => setEditing(null)}>
                  Huỷ
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="learning-card-question">{current.card.question}</p>
              {revealed ? (
                <>
                  <p className="learning-card-answer">{current.card.answer}</p>
                  <div
                    className="learning-grades"
                    role="group"
                    aria-label="Bạn nhớ thẻ này thế nào?"
                  >
                    {GRADE_OPTIONS.map((option) => (
                      <button
                        key={option.grade}
                        type="button"
                        className="btn"
                        title={option.hint}
                        disabled={busy}
                        onClick={() => grade(option.grade)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div className="actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setRevealed(true)}
                  >
                    Lật đáp án
                  </button>
                </div>
              )}
              <div className="row-actions learning-card-tools">
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={busy}
                  onClick={() =>
                    setEditing({ question: current.card.question, answer: current.card.answer })
                  }
                >
                  <UiIcon name="pencil" />
                  Sửa thẻ
                </button>
                <button type="button" className="btn btn-small" disabled={busy} onClick={suspend}>
                  Tạm ngưng thẻ
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  )
}
