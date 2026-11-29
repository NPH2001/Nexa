import { z } from 'zod'
import {
  LANDSCAPE_LIMITS,
  NODE_GROUPS,
  STEP_DIRECTIONS,
  isNameTaken,
  isSameConnection,
} from './model.js'

/**
 * Sơ đồ kiến trúc hệ thống: node là hệ thống, cạnh là kết nối có hướng, luồng là chuỗi bước đi qua
 * các cạnh. Xem `openspec/changes/add-system-landscape-simulator/design.md` L2.
 *
 * Luật toàn vẹn nằm trong `superRefine` của schema này và chỉ ở đây: renderer dùng nó trước khi lưu,
 * main dùng lại nó khi nhận `ba:landscape:save`.
 */

const id = z.string().trim().min(1).max(64)
const name = z.string().trim().min(1).max(LANDSCAPE_LIMITS.name)
const description = z.string().trim().max(LANDSCAPE_LIMITS.description)
/** Toạ độ trong `viewBox` của sơ đồ; giới hạn rộng chỉ để chặn giá trị vô lý. */
const coordinate = z.number().finite().min(-100_000).max(100_000)

export const landscapeNodeSchema = z.object({
  id,
  name,
  group: z.enum(NODE_GROUPS),
  description,
  x: coordinate,
  y: coordinate,
})
export type LandscapeNode = z.infer<typeof landscapeNodeSchema>

export const landscapeEdgeSchema = z.object({
  id,
  from: id,
  to: id,
  protocol: z.string().trim().max(LANDSCAPE_LIMITS.protocol),
  description,
})
export type LandscapeEdge = z.infer<typeof landscapeEdgeSchema>

export const flowStepSchema = z.object({
  id,
  edgeId: id,
  direction: z.enum(STEP_DIRECTIONS),
  message: z.string().trim().min(1).max(LANDSCAPE_LIMITS.message),
})
export type FlowStep = z.infer<typeof flowStepSchema>

export const transactionFlowSchema = z.object({
  id,
  name,
  description,
  steps: z.array(flowStepSchema).max(LANDSCAPE_LIMITS.steps),
})
export type TransactionFlow = z.infer<typeof transactionFlowSchema>

function duplicateIds(items: readonly { readonly id: string }[]): string[] {
  const seen = new Set<string>()
  const duplicates: string[] = []
  for (const item of items) {
    if (seen.has(item.id)) duplicates.push(item.id)
    seen.add(item.id)
  }
  return duplicates
}

export const landscapeSchema = z
  .object({
    nodes: z.array(landscapeNodeSchema).max(LANDSCAPE_LIMITS.nodes),
    edges: z.array(landscapeEdgeSchema).max(LANDSCAPE_LIMITS.edges),
    flows: z.array(transactionFlowSchema).max(LANDSCAPE_LIMITS.flows),
  })
  .superRefine((landscape, ctx) => {
    const issue = (message: string, path: (string | number)[]): void => {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path })
    }

    for (const [key, items] of [
      ['nodes', landscape.nodes],
      ['edges', landscape.edges],
      ['flows', landscape.flows],
    ] as const) {
      for (const duplicate of duplicateIds(items)) issue(`id trùng: ${duplicate}`, [key])
    }

    landscape.nodes.forEach((node, index) => {
      if (isNameTaken(landscape.nodes.slice(0, index), node.name)) {
        issue('tên hệ thống đã tồn tại', ['nodes', index, 'name'])
      }
    })

    const nodeIds = new Set(landscape.nodes.map((node) => node.id))
    landscape.edges.forEach((edge, index) => {
      if (!nodeIds.has(edge.from)) issue('nguồn không tồn tại', ['edges', index, 'from'])
      if (!nodeIds.has(edge.to)) issue('đích không tồn tại', ['edges', index, 'to'])
      if (edge.from === edge.to) issue('không tự nối', ['edges', index, 'to'])
      if (landscape.edges.slice(0, index).some((other) => isSameConnection(other, edge))) {
        issue('kết nối cùng giao thức đã tồn tại', ['edges', index, 'protocol'])
      }
    })

    const edgeIds = new Set(landscape.edges.map((edge) => edge.id))
    landscape.flows.forEach((flow, flowIndex) => {
      if (isNameTaken(landscape.flows.slice(0, flowIndex), flow.name)) {
        issue('tên luồng đã tồn tại', ['flows', flowIndex, 'name'])
      }
      for (const duplicate of duplicateIds(flow.steps)) {
        issue(`id bước trùng: ${duplicate}`, ['flows', flowIndex, 'steps'])
      }
      flow.steps.forEach((step, stepIndex) => {
        if (!edgeIds.has(step.edgeId)) {
          issue('kết nối không tồn tại', ['flows', flowIndex, 'steps', stepIndex, 'edgeId'])
        }
      })
    })
  })
export type Landscape = z.infer<typeof landscapeSchema>
