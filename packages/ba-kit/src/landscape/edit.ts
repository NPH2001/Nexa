import type { Landscape, LandscapeEdge, LandscapeNode, TransactionFlow } from './schema.js'

/**
 * Phép sửa thuần trên sơ đồ: nhận sơ đồ, trả sơ đồ mới, không đổi đầu vào. Không validate — sơ đồ
 * kết quả đi qua `landscapeSchema` trước khi lưu. Riêng việc xoá cần biết trước hậu quả (cạnh bị
 * xoá kèm, luồng chặn xoá) nên có hàm `*Impact` riêng để UI hỏi xác nhận.
 */

export function addNode(landscape: Landscape, node: LandscapeNode): Landscape {
  return { ...landscape, nodes: [...landscape.nodes, node] }
}

export function updateNode(
  landscape: Landscape,
  id: string,
  patch: Partial<Omit<LandscapeNode, 'id'>>,
): Landscape {
  return {
    ...landscape,
    nodes: landscape.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
  }
}

export function moveNode(landscape: Landscape, id: string, x: number, y: number): Landscape {
  return updateNode(landscape, id, { x, y })
}

/** Tên các luồng có bước đi qua một trong các cạnh. */
function flowsUsing(landscape: Landscape, edgeIds: ReadonlySet<string>): string[] {
  return landscape.flows
    .filter((flow) => flow.steps.some((step) => edgeIds.has(step.edgeId)))
    .map((flow) => flow.name)
}

export interface RemovalImpact {
  /** Cạnh sẽ bị xoá kèm (chỉ khi xoá node). */
  readonly edgeIds: readonly string[]
  /** Khác rỗng nghĩa là không được xoá. */
  readonly blockingFlows: readonly string[]
}

export function nodeRemovalImpact(landscape: Landscape, id: string): RemovalImpact {
  const edgeIds = landscape.edges
    .filter((edge) => edge.from === id || edge.to === id)
    .map((edge) => edge.id)
  return { edgeIds, blockingFlows: flowsUsing(landscape, new Set(edgeIds)) }
}

export function edgeRemovalImpact(landscape: Landscape, id: string): RemovalImpact {
  return { edgeIds: [], blockingFlows: flowsUsing(landscape, new Set([id])) }
}

/** Xoá node và các cạnh nối với nó. Nơi gọi kiểm `nodeRemovalImpact` trước. */
export function removeNode(landscape: Landscape, id: string): Landscape {
  return {
    ...landscape,
    nodes: landscape.nodes.filter((node) => node.id !== id),
    edges: landscape.edges.filter((edge) => edge.from !== id && edge.to !== id),
  }
}

export function addEdge(landscape: Landscape, edge: LandscapeEdge): Landscape {
  return { ...landscape, edges: [...landscape.edges, edge] }
}

export function updateEdge(
  landscape: Landscape,
  id: string,
  patch: Partial<Pick<LandscapeEdge, 'protocol' | 'description'>>,
): Landscape {
  return {
    ...landscape,
    edges: landscape.edges.map((edge) => (edge.id === id ? { ...edge, ...patch } : edge)),
  }
}

/** Nơi gọi kiểm `edgeRemovalImpact` trước. */
export function removeEdge(landscape: Landscape, id: string): Landscape {
  return { ...landscape, edges: landscape.edges.filter((edge) => edge.id !== id) }
}

/** Thêm luồng mới hoặc thay luồng cùng id, giữ nguyên vị trí trong danh sách. */
export function upsertFlow(landscape: Landscape, flow: TransactionFlow): Landscape {
  const exists = landscape.flows.some((entry) => entry.id === flow.id)
  return {
    ...landscape,
    flows: exists
      ? landscape.flows.map((entry) => (entry.id === flow.id ? flow : entry))
      : [...landscape.flows, flow],
  }
}

export function removeFlow(landscape: Landscape, id: string): Landscape {
  return { ...landscape, flows: landscape.flows.filter((flow) => flow.id !== id) }
}

/** Chuyển bước ở `from` tới vị trí `to`. Chỉ số ngoài phạm vi thì trả luồng nguyên vẹn. */
export function moveStep(flow: TransactionFlow, from: number, to: number): TransactionFlow {
  const count = flow.steps.length
  if (from === to || from < 0 || to < 0 || from >= count || to >= count) return flow
  const steps = [...flow.steps]
  const [moved] = steps.splice(from, 1)
  if (moved === undefined) return flow
  steps.splice(to, 0, moved)
  return { ...flow, steps }
}
