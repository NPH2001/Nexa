import type { FlowStep, Landscape, LandscapeEdge, TransactionFlow } from './schema.js'

/** Nguồn → đích thật sự của một bước: chiều `response` đi ngược cạnh. */
export function stepEndpoints(
  edge: Pick<LandscapeEdge, 'from' | 'to'>,
  step: Pick<FlowStep, 'direction'>,
): { readonly fromNodeId: string; readonly toNodeId: string } {
  return step.direction === 'request'
    ? { fromNodeId: edge.from, toNodeId: edge.to }
    : { fromNodeId: edge.to, toNodeId: edge.from }
}

export interface PlaybackFrame {
  readonly stepIndex: number
  readonly step: FlowStep
  readonly edge: LandscapeEdge
  readonly fromNodeId: string
  readonly toNodeId: string
  /** Mọi node/cạnh mà luồng đi qua — phần còn lại của sơ đồ bị làm mờ. */
  readonly flowNodeIds: ReadonlySet<string>
  readonly flowEdgeIds: ReadonlySet<string>
}

/**
 * Trạng thái tô sáng của bước `stepIndex`. `null` khi luồng không có bước đó hoặc bước trỏ tới cạnh
 * không còn (sơ đồ đã qua `landscapeSchema` thì không xảy ra).
 */
export function playbackFrame(
  landscape: Landscape,
  flow: TransactionFlow,
  stepIndex: number,
): PlaybackFrame | null {
  const step = flow.steps[stepIndex]
  if (step === undefined) return null
  const edges = new Map(landscape.edges.map((edge) => [edge.id, edge]))
  const edge = edges.get(step.edgeId)
  if (edge === undefined) return null

  const flowNodeIds = new Set<string>()
  const flowEdgeIds = new Set<string>()
  for (const entry of flow.steps) {
    const used = edges.get(entry.edgeId)
    if (used === undefined) continue
    flowEdgeIds.add(used.id)
    flowNodeIds.add(used.from)
    flowNodeIds.add(used.to)
  }

  return { stepIndex, step, edge, ...stepEndpoints(edge, step), flowNodeIds, flowEdgeIds }
}

/**
 * Chỉ số các bước không bắt đầu ở nơi bước trước kết thúc. Chỉ để cảnh báo: luồng thật có bước bất
 * đồng bộ (callback, batch) nên không chặn lưu.
 */
export function flowGaps(landscape: Landscape, flow: TransactionFlow): number[] {
  const edges = new Map(landscape.edges.map((edge) => [edge.id, edge]))
  const gaps: number[] = []
  let previousEnd: string | null = null
  flow.steps.forEach((step, index) => {
    const edge = edges.get(step.edgeId)
    if (edge === undefined) {
      previousEnd = null
      return
    }
    const { fromNodeId, toNodeId } = stepEndpoints(edge, step)
    if (previousEnd !== null && previousEnd !== fromNodeId) gaps.push(index)
    previousEnd = toNodeId
  })
  return gaps
}
