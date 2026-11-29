import type { Landscape, LandscapeEdge } from './schema.js'

/**
 * Phần không phụ thuộc Zod của sơ đồ kiến trúc: hằng số và phép so sánh dùng chung cho
 * `landscapeSchema` (main) và form trong renderer. Renderer cố ý không kéo Zod vào bundle, nên nó
 * chỉ import qua entry `@nexa/ba-kit/landscape`.
 */

export const LANDSCAPE_LIMITS = {
  nodes: 100,
  edges: 300,
  flows: 50,
  steps: 40,
  name: 80,
  description: 1000,
  protocol: 40,
  message: 500,
} as const

export const NODE_GROUPS = [
  'channel',
  'integration',
  'core',
  'payment',
  'card',
  'external',
  'data',
  'other',
] as const
export type LandscapeNodeGroup = (typeof NODE_GROUPS)[number]

export const STEP_DIRECTIONS = ['request', 'response'] as const
export type StepDirection = (typeof STEP_DIRECTIONS)[number]

/** Tên đã có trong danh sách (không phân biệt hoa thường), bỏ qua mục `exceptId`. */
export function isNameTaken(
  items: readonly { readonly id: string; readonly name: string }[],
  candidate: string,
  exceptId?: string,
): boolean {
  const key = candidate.trim().toLocaleLowerCase('vi')
  return items.some(
    (item) => item.id !== exceptId && item.name.trim().toLocaleLowerCase('vi') === key,
  )
}

/** Hai cạnh cùng nguồn, cùng đích và cùng giao thức (không phân biệt hoa thường) là một kết nối. */
export function isSameConnection(
  a: Pick<LandscapeEdge, 'from' | 'to' | 'protocol'>,
  b: Pick<LandscapeEdge, 'from' | 'to' | 'protocol'>,
): boolean {
  return (
    a.from === b.from &&
    a.to === b.to &&
    a.protocol.trim().toLocaleLowerCase('vi') === b.protocol.trim().toLocaleLowerCase('vi')
  )
}

export const EMPTY_LANDSCAPE: Landscape = { nodes: [], edges: [], flows: [] }
