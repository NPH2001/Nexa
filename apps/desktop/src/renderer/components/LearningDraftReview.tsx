import { useState } from 'react'
import type { LearningDraft, LearningPathDetail } from '@nexa/shared-types/renderer'
import { api } from '../bridge.js'
import {
  UNVERIFIED_LABEL,
  editableDraftToPayload,
  toEditableDraft,
  type EditableDraft,
} from './learning-ui.js'

/**
 * Duyệt bản nháp (D4): model đề xuất, người dùng là người ghi. Sửa hoặc bỏ từng bài và thẻ rồi
 * mới lưu; lưu thay toàn bộ bài và thẻ cũ.
 */
export function LearningDraftReview(props: {
  path: LearningPathDetail
  draft: LearningDraft
  onCancel: () => void
  onSaved: (path: LearningPathDetail) => void
  onError: (error: unknown, fallback: string) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState<EditableDraft>(() => toEditableDraft(props.draft))
  const [saving, setSaving] = useState(false)
  const payload = editableDraftToPayload(props.path.id, draft)
  const replacing = props.path.lessons.length > 0

  const patchLesson = (index: number, patch: Partial<EditableDraft['lessons'][number]>) =>
    setDraft((current) => ({
      ...current,
      lessons: current.lessons.map((lesson, i) => (i === index ? { ...lesson, ...patch } : lesson)),
    }))
  const patchCard = (index: number, patch: Partial<EditableDraft['cards'][number]>) =>
    setDraft((current) => ({
      ...current,
      cards: current.cards.map((card, i) => (i === index ? { ...card, ...patch } : card)),
    }))

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      props.onSaved(await api.learning.saveDraft(payload))
    } catch (error) {
      props.onError(error, 'Không lưu được lộ trình.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="goals-page">
      <header className="goals-header">
        <div>
          <p className="today-eyebrow">Bản nháp — chưa lưu</p>
          <h1>{props.path.title}</h1>
          <p className="muted">
            Đọc lại từng bài, sửa chỗ sai và bỏ chỗ không cần. Bài không trích nguồn nào được ghi rõ
            là chưa đối chiếu.
          </p>
          {props.draft.truncatedSources.length > 0 && (
            <p className="state-text" role="note">
              Nguồn quá dài đã được cắt bớt trước khi soạn:{' '}
              {props.draft.truncatedSources.join(', ')}.
            </p>
          )}
        </div>
        <div className="goals-header-side">
          <span className="tag">
            {String(payload.lessons.length)} bài · {String(payload.cards.length)} thẻ
          </span>
        </div>
      </header>

      {draft.lessons.map((lesson, index) => {
        const cards = draft.cards
          .map((card, cardIndex) => ({ card, cardIndex }))
          .filter(({ card }) => card.lessonIndex === index)
        return (
          <section
            key={index}
            className={`panel goal-section learning-draft-lesson ${lesson.kept ? '' : 'is-dropped'}`}
            aria-label={`Bài ${String(index + 1)}`}
          >
            <div className="goal-card-head">
              <label className="field learning-draft-title">
                <span>Bài {String(index + 1)}</span>
                <input
                  className="input"
                  value={lesson.title}
                  disabled={!lesson.kept}
                  onChange={(event) => patchLesson(index, { title: event.target.value })}
                />
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={lesson.kept}
                  onChange={(event) => patchLesson(index, { kept: event.target.checked })}
                />
                <span>Giữ bài này</span>
              </label>
            </div>
            {lesson.unverified && <span className="tag tag-warning">{UNVERIFIED_LABEL}</span>}
            <label className="field">
              <span>Nội dung</span>
              <textarea
                className="input"
                rows={6}
                value={lesson.body}
                disabled={!lesson.kept}
                onChange={(event) => patchLesson(index, { body: event.target.value })}
              />
            </label>
            {cards.length > 0 && (
              <fieldset className="field learning-draft-cards" disabled={!lesson.kept}>
                <legend>Thẻ ôn</legend>
                {cards.map(({ card, cardIndex }) => (
                  <div
                    key={cardIndex}
                    className={`learning-draft-card ${card.kept ? '' : 'is-dropped'}`}
                  >
                    <input
                      className="input"
                      aria-label="Câu hỏi"
                      value={card.question}
                      disabled={!card.kept}
                      onChange={(event) => patchCard(cardIndex, { question: event.target.value })}
                    />
                    <input
                      className="input"
                      aria-label="Đáp án"
                      value={card.answer}
                      disabled={!card.kept}
                      onChange={(event) => patchCard(cardIndex, { answer: event.target.value })}
                    />
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={card.kept}
                        onChange={(event) => patchCard(cardIndex, { kept: event.target.checked })}
                      />
                      <span>Giữ</span>
                    </label>
                  </div>
                ))}
              </fieldset>
            )}
          </section>
        )
      })}

      <div className="panel actions learning-draft-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving || payload.lessons.length === 0}
          onClick={() => void save()}
        >
          {replacing ? 'Lưu và thay bài cũ' : 'Lưu lộ trình'}
        </button>
        <button type="button" className="btn" disabled={saving} onClick={props.onCancel}>
          Bỏ bản nháp
        </button>
        {replacing && (
          <span className="muted small">
            Lưu sẽ thay toàn bộ bài và thẻ hiện có, kể cả lịch ôn của chúng.
          </span>
        )}
      </div>
    </div>
  )
}
