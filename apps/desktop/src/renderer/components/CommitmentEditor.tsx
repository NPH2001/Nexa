import { useState } from 'react'
import type { CommitmentStatus, Conversation } from '@nexa/shared-types/renderer'
import {
  COMMITMENT_STATUS_LABELS,
  describeCaseLinkChange,
  validateCommitmentDraft,
  type CommitmentDraft,
} from './commitment-ui.js'

export interface CaseOption {
  readonly id: string
  readonly title: string
}

/**
 * Form cam kết dùng chung cho Mục tiêu và vùng "Công việc của hồ sơ"
 * (openspec `connect-today-commitments-and-cases`, D3). Không tự lưu: chỉ `onSubmit` mới ghi.
 */
export function CommitmentEditor(props: {
  draft: CommitmentDraft
  onChange: (next: CommitmentDraft) => void
  conversations: readonly Conversation[]
  /** `null` khi BA Workbench tắt: không có ô chọn hồ sơ. */
  cases: readonly CaseOption[] | null
  /** Tạo từ hồ sơ: hồ sơ cố định, chỉ hiển thị. */
  caseLocked?: boolean
  /** Liên kết đang lưu trong DB khi sửa; `undefined` khi tạo mới. */
  previousCaseId?: string | null
  submitLabel: string
  busyLabel: string
  /** Editor này đang lưu. */
  saving: boolean
  /** Có thao tác khác đang chạy. */
  disabled: boolean
  onSubmit: () => void
  onCancel?: () => void
  cancelLabel?: string
  titleRef?: React.Ref<HTMLInputElement>
  /** Tiền tố id để hai editor trên cùng màn không trùng nhãn. */
  idPrefix: string
}): React.JSX.Element {
  const { draft, onChange } = props
  // Chỉ báo lỗi sau khi người dùng rời ô tiêu đề; nơi gọi đổi `key` để reset form.
  const [titleTouched, setTitleTouched] = useState(false)
  const validationMessage = validateCommitmentDraft(draft)
  const caseTitle = (id: string): string =>
    props.cases?.find((item) => item.id === id)?.title ?? 'Hồ sơ không còn khả dụng'
  const linkNotice =
    props.cases === null || props.caseLocked === true
      ? null
      : describeCaseLinkChange(
          props.previousCaseId ?? null,
          draft.caseId === '' ? null : draft.caseId,
          caseTitle,
        )
  const showError = titleTouched && validationMessage !== null

  return (
    <div className="goal-form">
      <label className="field goal-form-full">
        <span>Kết quả muốn đạt ({String(draft.title.length)}/200)</span>
        <input
          ref={props.titleRef}
          className="input"
          maxLength={200}
          value={draft.title}
          placeholder="Ví dụ: Hoàn tất kế hoạch pilot Nexa cho phòng Vận hành"
          onBlur={() => setTitleTouched(true)}
          onChange={(event) => onChange({ ...draft, title: event.target.value })}
        />
      </label>

      <label className="field goal-form-full">
        <span>Bước tiếp theo ({String(draft.nextAction.length)}/500)</span>
        <textarea
          className="input goal-next-action"
          maxLength={500}
          rows={3}
          value={draft.nextAction}
          placeholder="Một hành động cụ thể đủ nhỏ để bắt đầu"
          onChange={(event) => onChange({ ...draft, nextAction: event.target.value })}
        />
      </label>

      <label className="field">
        <span>Trạng thái</span>
        <select
          className="input"
          value={draft.status}
          onChange={(event) =>
            onChange({ ...draft, status: event.target.value as CommitmentStatus })
          }
        >
          {(Object.keys(COMMITMENT_STATUS_LABELS) as CommitmentStatus[]).map((status) => (
            <option key={status} value={status}>
              {COMMITMENT_STATUS_LABELS[status]}
            </option>
          ))}
        </select>
      </label>

      <label className="field">
        <span>Hội thoại nguồn</span>
        <select
          className="input"
          value={draft.sourceConversationId}
          onChange={(event) => onChange({ ...draft, sourceConversationId: event.target.value })}
        >
          <option value="">Không gắn hội thoại</option>
          {props.conversations.map((conversation) => (
            <option key={conversation.id} value={conversation.id}>
              {conversation.title}
            </option>
          ))}
        </select>
      </label>

      <label className="field">
        <span>Hạn hoàn thành</span>
        <input
          className="input"
          type="datetime-local"
          value={draft.dueAt}
          onChange={(event) => onChange({ ...draft, dueAt: event.target.value })}
        />
      </label>

      <label className="field">
        <span>Thời điểm check-in</span>
        <input
          className="input"
          type="datetime-local"
          value={draft.checkInAt}
          onChange={(event) => onChange({ ...draft, checkInAt: event.target.value })}
        />
      </label>

      {props.cases !== null &&
        (props.caseLocked === true ? (
          <p className="muted small goal-form-full">
            Hồ sơ: <strong>{caseTitle(draft.caseId)}</strong> · cam kết sẽ mang nhãn chỉ dùng nội
            bộ.
          </p>
        ) : (
          <label className="field goal-form-full">
            <span>Hồ sơ liên kết</span>
            <select
              id={`${props.idPrefix}-case`}
              className="input"
              value={draft.caseId}
              onChange={(event) => onChange({ ...draft, caseId: event.target.value })}
            >
              <option value="">Không gắn hồ sơ</option>
              {props.cases.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
        ))}

      {linkNotice !== null && (
        <p className="link-notice small goal-form-full" role="status">
          {linkNotice}
        </p>
      )}

      {showError && <p className="error-inline goal-form-full">{validationMessage}</p>}

      <div className="actions goal-form-full">
        <button
          type="button"
          className="btn btn-primary"
          onClick={props.onSubmit}
          disabled={validationMessage !== null || props.disabled}
        >
          {props.saving ? props.busyLabel : props.submitLabel}
        </button>
        {props.onCancel !== undefined && (
          <button type="button" className="btn" onClick={props.onCancel} disabled={props.saving}>
            {props.cancelLabel ?? 'Huỷ'}
          </button>
        )}
      </div>
    </div>
  )
}
