import { describe, expect, it } from 'vitest'
import { LEARNING_LIMITS } from '@nexa/shared-types'
import { parseLearningOutput, toDraft } from './output.js'

const lesson = (sourceRefs: string[] = []) => ({
  title: 'Bài',
  body: 'Nội dung',
  keyPoints: ['Ý'],
  sourceRefs,
})

describe('parseLearningOutput', () => {
  it('nhận đầu ra hợp lệ', () => {
    const result = parseLearningOutput(
      { lessons: [lesson(['s1'])], cards: [{ lessonIndex: 0, question: 'Q', answer: 'A' }] },
      ['s1'],
    )
    expect(result.ok).toBe(true)
  })

  it('id nguồn bịa ⇒ sai schema, lỗi chỉ có đường dẫn trường', () => {
    const result = parseLearningOutput({ lessons: [lesson(['bia'])], cards: [] }, ['s1'])
    expect(result).toEqual({ ok: false, issue: 'lessons.0.sourceRefs.0: custom' })
  })

  it('thẻ trỏ ra ngoài bài hoặc quá số thẻ mỗi bài ⇒ sai schema', () => {
    const card = { lessonIndex: 0, question: 'Q', answer: 'A' }
    expect(
      parseLearningOutput({ lessons: [lesson()], cards: [{ ...card, lessonIndex: 1 }] }, []).ok,
    ).toBe(false)
    const tooMany = Array.from({ length: LEARNING_LIMITS.cardsPerLesson + 1 }, () => card)
    expect(parseLearningOutput({ lessons: [lesson()], cards: tooMany }, []).ok).toBe(false)
  })

  it('quá số bài hoặc thân bài quá dài ⇒ sai schema', () => {
    const many = Array.from({ length: LEARNING_LIMITS.lessonsPerPath + 1 }, () => lesson())
    expect(parseLearningOutput({ lessons: many, cards: [] }, []).ok).toBe(false)
    const long = { ...lesson(), body: 'x'.repeat(LEARNING_LIMITS.lessonBodyMax + 1) }
    expect(parseLearningOutput({ lessons: [long], cards: [] }, []).ok).toBe(false)
  })
})

describe('toDraft', () => {
  it('bài không trích nguồn là chưa đối chiếu', () => {
    const result = parseLearningOutput({ lessons: [lesson(), lesson(['s1', 's1'])], cards: [] }, [
      's1',
    ])
    if (!result.ok) throw new Error(result.issue)
    const draft = toDraft(result.output)
    expect(draft.lessons.map((l) => l.unverified)).toEqual([true, false])
    expect(draft.lessons[1]?.sourceIds).toEqual(['s1'])
  })
})
