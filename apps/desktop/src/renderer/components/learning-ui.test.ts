import { describe, expect, it } from 'vitest'
import {
  advanceQueue,
  editableDraftToPayload,
  progressFacts,
  todayReviewLine,
  toEditableDraft,
  validatePathFields,
} from './learning-ui.js'

const draft = toEditableDraft({
  lessons: [
    { title: 'Một', body: 'A', keyPoints: [' ý ', ''], sourceIds: ['s1'], unverified: false },
    { title: 'Hai', body: 'B', keyPoints: [], sourceIds: [], unverified: true },
    { title: 'Ba', body: 'C', keyPoints: [], sourceIds: [], unverified: true },
  ],
  cards: [
    { lessonIndex: 0, question: 'Q0', answer: 'A0' },
    { lessonIndex: 1, question: 'Q1', answer: 'A1' },
    { lessonIndex: 2, question: 'Q2', answer: 'A2' },
  ],
  truncatedSources: [],
})

describe('editableDraftToPayload', () => {
  it('bỏ một bài thì bỏ thẻ của nó và đánh lại chỉ số', () => {
    const edited = {
      ...draft,
      lessons: draft.lessons.map((lesson, i) => ({ ...lesson, kept: i !== 1 })),
    }
    const payload = editableDraftToPayload('p', edited)
    expect(payload.lessons.map((l) => l.title)).toEqual(['Một', 'Ba'])
    expect(payload.lessons[0]?.keyPoints).toEqual(['ý'])
    expect(payload.cards).toEqual([
      { lessonIndex: 0, question: 'Q0', answer: 'A0' },
      { lessonIndex: 1, question: 'Q2', answer: 'A2' },
    ])
  })

  it('bỏ thẻ hoặc để trống thì không lưu thẻ đó', () => {
    const edited = {
      ...draft,
      cards: draft.cards.map((card, i) => ({
        ...card,
        kept: i !== 0,
        answer: i === 2 ? ' ' : card.answer,
      })),
    }
    expect(editableDraftToPayload('p', edited).cards).toEqual([
      { lessonIndex: 1, question: 'Q1', answer: 'A1' },
    ])
  })
})

describe('advanceQueue', () => {
  it('"Quên" đưa thẻ về cuối hàng, mức khác thì rời phiên', () => {
    expect(advanceQueue(['a', 'b', 'c'], 'again')).toEqual(['b', 'c', 'a'])
    expect(advanceQueue(['a', 'b'], 'good')).toEqual(['b'])
    expect(advanceQueue([], 'good')).toEqual([])
  })
})

describe('hiển thị', () => {
  it('dòng Hôm nay chỉ hiện khi có thẻ', () => {
    expect(todayReviewLine(0)).toBeNull()
    expect(todayReviewLine(7)).toBe('Ôn tập hôm nay: 7 thẻ')
  })

  it('tiến độ là số đếm', () => {
    expect(
      progressFacts({
        lessonsDone: 1,
        lessonsTotal: 4,
        cardsDue: 2,
        cardsMastered: 0,
        cardsTotal: 9,
      }),
    ).toEqual(['1/4 bài đã học', '2 thẻ đến hạn', '0/9 thẻ đã vững'])
  })

  it('kiểm tên và mục tiêu', () => {
    expect(validatePathFields('  ', '')).toBe('Nhập tên lộ trình.')
    expect(validatePathFields('x'.repeat(101), '')).toContain('100')
    expect(validatePathFields('Kafka', '')).toBeNull()
  })
})
