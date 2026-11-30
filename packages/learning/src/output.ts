import {
  LEARNING_LIMITS,
  type LearningDraftCard,
  type LearningDraftLesson,
} from '@nexa/shared-types'
import { z } from 'zod'

const L = LEARNING_LIMITS

/**
 * Schema đầu ra model khi soạn bài (D4). Dựng theo từng request vì `sourceRefs` chỉ được là id
 * nguồn có trong CHÍNH request đó — id bịa ra làm cả bản nháp sai schema và được thử lại.
 */
export function learningOutputSchema(referenceableSourceIds: readonly string[]) {
  const ids = new Set(referenceableSourceIds)
  return z
    .object({
      lessons: z
        .array(
          z.object({
            title: z.string().trim().min(1).max(L.lessonTitleMax),
            body: z.string().trim().min(1).max(L.lessonBodyMax),
            keyPoints: z.array(z.string().trim().min(1).max(L.keyPointMax)).max(L.keyPointsMax),
            sourceRefs: z
              .array(z.string().refine((id) => ids.has(id), { message: 'unknown source id' }))
              .max(L.sourcesPerPath),
          }),
        )
        .min(1)
        .max(L.lessonsPerPath),
      cards: z.array(
        z.object({
          lessonIndex: z.number().int().min(0),
          question: z.string().trim().min(1).max(L.cardTextMax),
          answer: z.string().trim().min(1).max(L.cardTextMax),
        }),
      ),
    })
    .superRefine((value, ctx) => {
      const perLesson = new Map<number, number>()
      value.cards.forEach((card, index) => {
        if (card.lessonIndex >= value.lessons.length) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['cards', index, 'lessonIndex'],
            message: 'lesson out of range',
          })
        }
        const count = (perLesson.get(card.lessonIndex) ?? 0) + 1
        perLesson.set(card.lessonIndex, count)
        if (count > L.cardsPerLesson) {
          ctx.addIssue({
            code: z.ZodIssueCode.too_big,
            maximum: L.cardsPerLesson,
            inclusive: true,
            type: 'array',
            path: ['cards', index],
          })
        }
      })
    })
}

export type LearningOutput = z.infer<ReturnType<typeof learningOutputSchema>>

/**
 * Kiểm đầu ra thô của model. Lỗi chỉ gồm đường dẫn trường và mã Zod — không lặp lại nội dung
 * nguồn khi nói lại với model.
 */
export function parseLearningOutput(
  json: unknown,
  referenceableSourceIds: readonly string[],
): { ok: true; output: LearningOutput } | { ok: false; issue: string } {
  const parsed = learningOutputSchema(referenceableSourceIds).safeParse(json)
  if (parsed.success) return { ok: true, output: parsed.data }
  return {
    ok: false,
    issue: parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join('.')}: ${issue.code}`)
      .join('; '),
  }
}

/** Bài không trích nguồn nào là "chưa đối chiếu" — gồm mọi bài của lộ trình chỉ có chủ đề. */
export function toDraft(output: LearningOutput): {
  lessons: LearningDraftLesson[]
  cards: LearningDraftCard[]
} {
  return {
    lessons: output.lessons.map((lesson) => ({
      title: lesson.title,
      body: lesson.body,
      keyPoints: lesson.keyPoints,
      sourceIds: [...new Set(lesson.sourceRefs)],
      unverified: lesson.sourceRefs.length === 0,
    })),
    cards: output.cards.map((card) => ({ ...card })),
  }
}
