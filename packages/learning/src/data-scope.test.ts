import { describe, expect, it } from 'vitest'
import { learningDataScope, learningGenerationPolicy } from './data-scope.js'

describe('learningDataScope', () => {
  it('wiki hoặc tri thức BA ⇒ internal_only', () => {
    expect(learningDataScope(['topic', 'wiki_page'])).toBe('internal_only')
    expect(learningDataScope(['ba_knowledge'])).toBe('internal_only')
    expect(learningDataScope(['document', 'topic'])).toBe('standard')
    expect(learningDataScope([])).toBe('standard')
  })
})

describe('learningGenerationPolicy', () => {
  it('chỉ chủ đề ⇒ public, không cổng tài liệu', () => {
    expect(learningGenerationPolicy('standard', ['topic'])).toEqual({
      oneShotScope: 'public',
      needsDocumentGate: false,
    })
  })

  it('tài liệu ⇒ qua cổng tài liệu', () => {
    expect(learningGenerationPolicy('standard', ['document']).needsDocumentGate).toBe(true)
  })

  it('nhãn đã lưu internal_only giữ nguyên dù không còn nguồn nội bộ', () => {
    expect(learningGenerationPolicy('internal_only', ['topic']).oneShotScope).toBe('internal_only')
  })
})
