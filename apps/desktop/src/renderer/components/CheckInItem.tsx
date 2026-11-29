import { useId, useRef, useState } from 'react'
import type { CheckInSuggestion } from '@nexa/shared-types/renderer'
import { describeCheckInReason } from './today-ui.js'

export type SnoozeMinutes = 60 | 1440 | 10080

const SNOOZE_OPTIONS: readonly { value: SnoozeMinutes; label: string }[] = [
  { value: 60, label: '1 giờ' },
  { value: 1440, label: '1 ngày' },
  { value: 10080, label: '1 tuần' },
]

type Panel = 'snooze' | 'more'

/**
 * Một thẻ check-in. Mặc định chỉ có ba nút; "Nhắc lại sau" và "Tuỳ chọn khác" mở rộng ngay trong
 * thẻ (không dùng popover). Bốn hành động và ngữ nghĩa giữ nguyên theo
 * add-proactive-check-ins-and-agent-activity.
 */
export function CheckInItem(props: {
  suggestion: CheckInSuggestion
  busy: boolean
  /** Hồ sơ gắn với cam kết; `null` khi không có hoặc BA đang tắt. */
  linkedCaseId: string | null
  onRespond: (action: 'acted' | 'snoozed' | 'dismissed' | 'muted', minutes?: SnoozeMinutes) => void
  onOpenCase: (caseId: string) => void
}): React.JSX.Element {
  const { suggestion, busy, linkedCaseId } = props
  const [open, setOpen] = useState<Panel | null>(null)
  const snoozeRef = useRef<HTMLButtonElement | null>(null)
  const moreRef = useRef<HTMLButtonElement | null>(null)
  const panelId = useId()

  const toggle = (panel: Panel): void => setOpen((current) => (current === panel ? null : panel))

  const closeOnEscape = (event: React.KeyboardEvent): void => {
    if (event.key !== 'Escape' || open === null) return
    event.stopPropagation()
    const opener = open === 'snooze' ? snoozeRef.current : moreRef.current
    setOpen(null)
    opener?.focus()
  }

  return (
    <li className="today-checkin-item" onKeyDown={closeOnEscape}>
      <div className="today-checkin-copy">
        <div className="goal-tags">
          <span className="commitment-attention attention-soon">
            {suggestion.triggerKind === 'due' ? 'Đến hạn' : 'Check-in'}
          </span>
          <span className="muted small">
            {describeCheckInReason(suggestion.triggerKind, suggestion.triggerAt)}
          </span>
        </div>
        <strong>{suggestion.title}</strong>
        <p className="today-checkin-next">
          {suggestion.nextAction ?? 'Chưa có bước tiếp theo cho cam kết này.'}
        </p>
      </div>
      <div className="today-checkin-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => props.onRespond('acted')}
        >
          {busy ? 'Đang cập nhật…' : 'Thực hiện'}
        </button>
        <button
          ref={snoozeRef}
          type="button"
          className={`btn ${open === 'snooze' ? 'btn-active' : ''}`}
          disabled={busy}
          aria-expanded={open === 'snooze'}
          aria-controls={open === 'snooze' ? panelId : undefined}
          onClick={() => toggle('snooze')}
        >
          Nhắc lại sau
        </button>
        <button
          ref={moreRef}
          type="button"
          className={`btn ${open === 'more' ? 'btn-active' : ''}`}
          disabled={busy}
          aria-expanded={open === 'more'}
          aria-controls={open === 'more' ? panelId : undefined}
          onClick={() => toggle('more')}
        >
          Tuỳ chọn khác
        </button>
      </div>
      {open === 'snooze' && (
        <div id={panelId} className="today-checkin-panel" role="group" aria-label="Nhắc lại sau">
          {SNOOZE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => props.onRespond('snoozed', option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
      {open === 'more' && (
        <div id={panelId} className="today-checkin-panel" role="group" aria-label="Tuỳ chọn khác">
          {linkedCaseId !== null && (
            // Chỉ điều hướng: không phản hồi check-in, không đổi cam kết.
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => props.onOpenCase(linkedCaseId)}
            >
              Mở hồ sơ liên quan
            </button>
          )}
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() => props.onRespond('dismissed')}
          >
            Bỏ qua
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() => props.onRespond('muted')}
          >
            Không nhắc việc này nữa
          </button>
        </div>
      )}
    </li>
  )
}
