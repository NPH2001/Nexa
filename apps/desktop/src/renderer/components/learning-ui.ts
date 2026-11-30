import { LEARNING_LIMITS } from '@nexa/shared-types/renderer'
import type {
  LearningDataScope,
  LearningDraft,
  LearningGrade,
  LearningProgress,
  LearningSourceKind,
  LearningSourceRejection,
} from '@nexa/shared-types/renderer'
import type { LearningSaveDraftPayload } from '../bridge.js'

/** Logic thuần của không gian Tự học (openspec `add-learning-space`) — tách khỏi component để test. */

export const UNVERIFIED_LABEL = 'Model soạn — chưa đối chiếu nguồn'

export const GRADE_OPTIONS: readonly { grade: LearningGrade; label: string; hint: string }[] = [
  { grade: 'again', label: 'Quên', hint: 'Ôn lại ngay trong phiên này' },
  { grade: 'hard', label: 'Khó', hint: 'Nhớ được nhưng chật vật' },
  { grade: 'good', label: 'Được', hint: 'Nhớ đúng' },
  { grade: 'easy', label: 'Dễ', hint: 'Nhớ ngay, không cần nghĩ' },
]

export const SOURCE_KIND_LABELS: Record<LearningSourceKind, string> = {
  topic: 'Chủ đề',
  document: 'Tài liệu',
  wiki_page: 'Trang wiki',
  ba_knowledge: 'Tri thức nghiệp vụ',
}

export const DATA_SCOPE_LABELS: Record<LearningDataScope, string> = {
  standard: 'Theo cổng tài liệu',
  internal_only: 'Chỉ model nội bộ',
}

const REJECTION_MESSAGES: Record<LearningSourceRejection, string> = {
  empty: 'Nguồn không có chữ nào để học.',
  wiki_unrecognized: 'Không nhận ra trang wiki. Dán URL trang Confluence/XWiki hoặc id trang.',
  wiki_host_not_configured:
    'Trang này không thuộc kết nối Confluence hay XWiki nào đã cấu hình, nên Nexa không đọc nó.',
  wiki_unreadable:
    'Không đọc được trang wiki (chưa kết nối, không có quyền hoặc trang không tồn tại).',
  ba_not_confirmed: 'Chỉ dùng được tri thức nghiệp vụ đã xác nhận.',
}

export function sourceRejectionMessage(reason: LearningSourceRejection): string {
  return REJECTION_MESSAGES[reason]
}

export function validatePathFields(title: string, goal: string): string | null {
  const name = title.trim()
  if (name === '') return 'Nhập tên lộ trình.'
  if (name.length > LEARNING_LIMITS.titleMax) {
    return `Tên tối đa ${String(LEARNING_LIMITS.titleMax)} ký tự.`
  }
  if (goal.trim().length > LEARNING_LIMITS.goalMax) {
    return `Mục tiêu tối đa ${String(LEARNING_LIMITS.goalMax)} ký tự.`
  }
  return null
}

/** Tiến độ bằng số đếm — không chuỗi ngày, không điểm (D7). */
export function progressFacts(progress: LearningProgress): string[] {
  return [
    `${String(progress.lessonsDone)}/${String(progress.lessonsTotal)} bài đã học`,
    `${String(progress.cardsDue)} thẻ đến hạn`,
    `${String(progress.cardsMastered)}/${String(progress.cardsTotal)} thẻ đã vững`,
  ]
}

/** Dòng trên Hôm nay. `null` ⇒ không hiện gì (D7). Chỉ số đếm, không nội dung thẻ. */
export function todayReviewLine(count: number): string | null {
  return count > 0 ? `Ôn tập hôm nay: ${String(count)} thẻ` : null
}

// ── Bản nháp có thể sửa ─────────────────────────────────────────────────

export interface EditableLesson {
  title: string
  body: string
  keyPoints: string[]
  sourceIds: string[]
  unverified: boolean
  kept: boolean
}

export interface EditableCard {
  lessonIndex: number
  question: string
  answer: string
  kept: boolean
}

export interface EditableDraft {
  lessons: EditableLesson[]
  cards: EditableCard[]
}

export function toEditableDraft(draft: LearningDraft): EditableDraft {
  return {
    lessons: draft.lessons.map((lesson) => ({
      ...lesson,
      keyPoints: [...lesson.keyPoints],
      sourceIds: [...lesson.sourceIds],
      kept: true,
    })),
    cards: draft.cards.map((card) => ({ ...card, kept: true })),
  }
}

/**
 * Bản nháp đã duyệt ⇒ payload lưu. Bỏ một bài thì bỏ luôn thẻ của nó và đánh lại `lessonIndex`;
 * chữ được cắt khoảng trắng, ô trống thì bỏ.
 */
export function editableDraftToPayload(
  pathId: string,
  draft: EditableDraft,
): LearningSaveDraftPayload {
  const remap = new Map<number, number>()
  const lessons: LearningSaveDraftPayload['lessons'] = []
  draft.lessons.forEach((lesson, index) => {
    if (!lesson.kept || lesson.title.trim() === '' || lesson.body.trim() === '') return
    remap.set(index, lessons.length)
    lessons.push({
      title: lesson.title.trim(),
      body: lesson.body.trim(),
      keyPoints: lesson.keyPoints.map((point) => point.trim()).filter((point) => point !== ''),
      sourceIds: lesson.sourceIds,
    })
  })
  const cards = draft.cards.flatMap((card) => {
    const lessonIndex = remap.get(card.lessonIndex)
    if (!card.kept || lessonIndex === undefined) return []
    const question = card.question.trim()
    const answer = card.answer.trim()
    return question === '' || answer === '' ? [] : [{ lessonIndex, question, answer }]
  })
  return { pathId, lessons, cards }
}

// ── Phiên ôn ────────────────────────────────────────────────────────────

/**
 * Hàng đợi sau khi chấm thẻ đầu: "Quên" đưa thẻ về cuối hàng để gặp lại trong phiên (D6),
 * mức khác thì thẻ rời phiên.
 */
export function advanceQueue<T>(queue: readonly T[], grade: LearningGrade): T[] {
  const [head, ...rest] = queue
  if (head === undefined) return []
  return grade === 'again' ? [...rest, head] : rest
}
