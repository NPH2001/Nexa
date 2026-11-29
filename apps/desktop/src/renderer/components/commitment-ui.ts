import type { Commitment, CommitmentStatus } from '@nexa/shared-types/renderer'
import { formatDateTime } from './datetime-ui.js'

export type CommitmentAttentionTone = 'overdue' | 'soon' | 'blocked' | 'normal' | 'paused'

export interface CommitmentAttention {
  readonly tone: CommitmentAttentionTone
  readonly label: string
  readonly sortRank: number
  readonly timestamp: number
}

const HOUR_MS = 60 * 60 * 1000

export function getCommitmentAttention(
  commitment: Commitment,
  now = new Date(),
): CommitmentAttention {
  const nowMs = now.getTime()
  const dueMs = parseTime(commitment.dueAt)
  const checkInMs = parseTime(commitment.checkInAt)

  if (dueMs !== null && dueMs <= nowMs) {
    return { tone: 'overdue', label: 'Đã quá hạn', sortRank: 0, timestamp: dueMs }
  }
  if (checkInMs !== null && checkInMs <= nowMs) {
    return { tone: 'overdue', label: 'Đến lúc check-in', sortRank: 1, timestamp: checkInMs }
  }
  if (commitment.status === 'blocked') {
    return {
      tone: 'blocked',
      label: 'Đang bị chặn',
      sortRank: 2,
      timestamp: Math.min(dueMs ?? Number.POSITIVE_INFINITY, checkInMs ?? Number.POSITIVE_INFINITY),
    }
  }
  if (checkInMs !== null && checkInMs - nowMs <= 24 * HOUR_MS) {
    return { tone: 'soon', label: 'Check-in trong 24 giờ', sortRank: 3, timestamp: checkInMs }
  }
  if (dueMs !== null && dueMs - nowMs <= 48 * HOUR_MS) {
    return { tone: 'soon', label: 'Đến hạn trong 48 giờ', sortRank: 4, timestamp: dueMs }
  }
  if (commitment.status === 'paused') {
    return {
      tone: 'paused',
      label: 'Đang tạm dừng',
      sortRank: 6,
      timestamp: Math.min(dueMs ?? Number.POSITIVE_INFINITY, checkInMs ?? Number.POSITIVE_INFINITY),
    }
  }
  return {
    tone: 'normal',
    label: 'Đang thực hiện',
    sortRank: 5,
    timestamp: Math.min(dueMs ?? Number.POSITIVE_INFINITY, checkInMs ?? Number.POSITIVE_INFINITY),
  }
}

export function sortCommitmentsForToday(
  commitments: readonly Commitment[],
  now = new Date(),
): Commitment[] {
  return commitments
    .filter((commitment) => commitment.status !== 'completed' && commitment.status !== 'paused')
    .map((commitment) => ({ commitment, attention: getCommitmentAttention(commitment, now) }))
    .sort((left, right) => {
      const rankDiff = left.attention.sortRank - right.attention.sortRank
      if (rankDiff !== 0) return rankDiff
      const timeDiff = left.attention.timestamp - right.attention.timestamp
      if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff
      return Date.parse(right.commitment.updatedAt) - Date.parse(left.commitment.updatedAt)
    })
    .map(({ commitment }) => commitment)
}

export function toDateTimeLocalValue(iso: string | null): string {
  if (iso === null) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const offsetMs = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16)
}

export function dateTimeLocalToIso(value: string): string | null {
  if (value.trim() === '') return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

export function formatCommitmentDate(value: string | null): string {
  return value === null ? 'Không đặt' : formatDateTime(value)
}

export type CommitmentMetaItem =
  | { readonly key: 'due' | 'checkIn' | 'updated'; readonly text: string }
  | { readonly key: 'source'; readonly text: string; readonly conversationId: string | null }
  | { readonly key: 'case'; readonly text: string; readonly caseId: string }

/**
 * Dòng thông tin của thẻ cam kết (openspec `list-first-editors` D5): chỉ những trường đã đặt,
 * theo thứ tự hạn, check-in, nguồn, hồ sơ, cập nhật. Hạn chưa đặt đã được nhãn attention nói, nên
 * ở đây không lặp lại "Không đặt".
 *
 * `sourceTitle`: tên hội thoại nguồn, `null` khi id còn mà hội thoại đã bị xoá.
 * `caseTitle`: `null` khi không hiện hồ sơ (BA tắt hoặc không gắn).
 */
export function commitmentMetaItems(
  commitment: Commitment,
  options: { readonly sourceTitle: string | null; readonly caseTitle: string | null },
): CommitmentMetaItem[] {
  const items: CommitmentMetaItem[] = []
  if (commitment.dueAt !== null) {
    items.push({ key: 'due', text: `Hạn ${formatDateTime(commitment.dueAt)}` })
  }
  if (commitment.checkInAt !== null) {
    items.push({ key: 'checkIn', text: `Check-in ${formatDateTime(commitment.checkInAt)}` })
  }
  if (commitment.sourceConversationId !== null) {
    items.push(
      options.sourceTitle === null
        ? { key: 'source', text: 'Hội thoại nguồn đã bị xoá', conversationId: null }
        : {
            key: 'source',
            text: options.sourceTitle,
            conversationId: commitment.sourceConversationId,
          },
    )
  }
  if (commitment.caseId !== null && options.caseTitle !== null) {
    items.push({ key: 'case', text: options.caseTitle, caseId: commitment.caseId })
  }
  items.push({ key: 'updated', text: `Cập nhật ${formatDateTime(commitment.updatedAt)}` })
  return items
}

function parseTime(value: string | null): number | null {
  if (value === null) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : time
}

// ── Bản nháp cam kết, dùng chung cho Mục tiêu và vùng công việc của hồ sơ ─────────────

export const COMMITMENT_STATUS_LABELS: Readonly<Record<CommitmentStatus, string>> = {
  active: 'Đang thực hiện',
  blocked: 'Đang bị chặn',
  paused: 'Tạm dừng',
  completed: 'Hoàn thành',
}

export interface CommitmentDraft {
  readonly title: string
  readonly nextAction: string
  readonly status: CommitmentStatus
  readonly dueAt: string
  readonly checkInAt: string
  readonly sourceConversationId: string
  /** `''` nghĩa là không gắn hồ sơ. */
  readonly caseId: string
}

export function emptyCommitmentDraft(caseId: string | null = null): CommitmentDraft {
  return {
    title: '',
    nextAction: '',
    status: 'active',
    dueAt: '',
    checkInAt: '',
    sourceConversationId: '',
    caseId: caseId ?? '',
  }
}

export function draftFromCommitment(commitment: Commitment): CommitmentDraft {
  return {
    title: commitment.title,
    nextAction: commitment.nextAction ?? '',
    status: commitment.status,
    dueAt: toDateTimeLocalValue(commitment.dueAt),
    checkInAt: toDateTimeLocalValue(commitment.checkInAt),
    sourceConversationId: commitment.sourceConversationId ?? '',
    caseId: commitment.caseId ?? '',
  }
}

export function validateCommitmentDraft(draft: CommitmentDraft): string | null {
  if (draft.title.trim() === '') return 'Kết quả muốn đạt không được để trống.'
  if (draft.title.trim().length > 200) return 'Kết quả muốn đạt tối đa 200 ký tự.'
  if (draft.nextAction.trim().length > 500) return 'Bước tiếp theo tối đa 500 ký tự.'
  return null
}

export interface CommitmentPayload {
  readonly title: string
  readonly nextAction: string | null
  readonly status: CommitmentStatus
  readonly dueAt: string | null
  readonly checkInAt: string | null
  readonly sourceConversationId: string | null
  readonly caseId?: string | null
}

/**
 * Payload lưu từ bản nháp.
 *
 * `caseId` chỉ có mặt khi liên kết thật sự đổi (hoặc khi tạo mới có hồ sơ): main chặn mọi
 * thao tác quan hệ khi BA Workbench tắt, nên một lần lưu nội dung thường không được kéo theo
 * trường quan hệ. `previousCaseId` là liên kết đang lưu trong DB, `undefined` khi tạo mới.
 */
export function draftToPayload(
  draft: CommitmentDraft,
  previousCaseId?: string | null,
): CommitmentPayload {
  const nextCaseId = draft.caseId === '' ? null : draft.caseId
  const caseChanged =
    previousCaseId === undefined ? nextCaseId !== null : nextCaseId !== previousCaseId
  return {
    title: draft.title.trim(),
    nextAction: draft.nextAction.trim() === '' ? null : draft.nextAction.trim(),
    status: draft.status,
    dueAt: dateTimeLocalToIso(draft.dueAt),
    checkInAt: dateTimeLocalToIso(draft.checkInAt),
    sourceConversationId:
      draft.sourceConversationId.trim() === '' ? null : draft.sourceConversationId,
    ...(caseChanged ? { caseId: nextCaseId } : {}),
  }
}

/**
 * Câu xác nhận đổi liên kết, hiện TRƯỚC khi lưu (D1): người dùng phải thấy hồ sơ cũ và mới.
 * `null` khi liên kết không đổi.
 */
export function describeCaseLinkChange(
  previousCaseId: string | null,
  nextCaseId: string | null,
  caseTitle: (id: string) => string,
): string | null {
  if (previousCaseId === nextCaseId) return null
  if (previousCaseId === null && nextCaseId !== null) {
    return `Sẽ gắn vào hồ sơ “${caseTitle(nextCaseId)}”. Cam kết sẽ mang nhãn chỉ dùng nội bộ.`
  }
  if (previousCaseId !== null && nextCaseId === null) {
    return `Sẽ gỡ khỏi hồ sơ “${caseTitle(previousCaseId)}”. Nhãn chỉ dùng nội bộ vẫn được giữ.`
  }
  return `Sẽ chuyển từ hồ sơ “${caseTitle(previousCaseId as string)}” sang “${caseTitle(nextCaseId as string)}”.`
}

/** Công việc của một hồ sơ: việc mở giữ thứ tự từ main, việc xong tách riêng. */
export function splitCaseWork(commitments: readonly Commitment[]): {
  readonly open: Commitment[]
  readonly completed: Commitment[]
} {
  return {
    open: commitments.filter((commitment) => commitment.status !== 'completed'),
    completed: commitments.filter((commitment) => commitment.status === 'completed'),
  }
}
