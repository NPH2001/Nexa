import type { LearningDataScope, LearningSourceKind } from '@nexa/shared-types'

/** Nguồn nội bộ của tổ chức: có một nguồn loại này là lộ trình thành `internal_only` (D3). */
const INTERNAL_KINDS: ReadonlySet<LearningSourceKind> = new Set(['wiki_page', 'ba_knowledge'])

export function learningDataScope(kinds: readonly LearningSourceKind[]): LearningDataScope {
  return kinds.some((kind) => INTERNAL_KINDS.has(kind)) ? 'internal_only' : 'standard'
}

/**
 * Cách gọi model khi soạn bài (D3). Tính từ nhãn ĐÃ LƯU của lộ trình chứ không chỉ từ nguồn hiện
 * có: bỏ nguồn wiki cuối cùng không mở lại đường ra provider ngoài.
 */
export interface LearningGenerationPolicy {
  readonly oneShotScope: 'internal_only' | 'public'
  readonly needsDocumentGate: boolean
}

export function learningGenerationPolicy(
  pathScope: LearningDataScope,
  kinds: readonly LearningSourceKind[],
): LearningGenerationPolicy {
  const internal = pathScope === 'internal_only' || learningDataScope(kinds) === 'internal_only'
  return {
    oneShotScope: internal ? 'internal_only' : 'public',
    needsDocumentGate: kinds.includes('document'),
  }
}
