import { describe, expect, it } from 'vitest'
import {
  addEdge,
  addNode,
  edgeRemovalImpact,
  moveNode,
  moveStep,
  nodeRemovalImpact,
  removeEdge,
  removeFlow,
  removeNode,
  updateEdge,
  updateNode,
  upsertFlow,
} from './edit.js'
import { edge, node, transferLandscape } from './fixture.test-helper.js'

describe('phép sửa sơ đồ', () => {
  it('thêm, sửa, dịch node mà không đổi đầu vào', () => {
    const before = transferLandscape()
    const added = addNode(before, node('crm', 'CRM'))
    const renamed = updateNode(added, 'crm', { name: 'CRM 2', group: 'data' })
    const moved = moveNode(renamed, 'crm', 10, 20)

    expect(before.nodes).toHaveLength(4)
    expect(moved.nodes.find((entry) => entry.id === 'crm')).toMatchObject({
      name: 'CRM 2',
      group: 'data',
      x: 10,
      y: 20,
    })
  })

  it('xoá node kèm các cạnh nối với nó', () => {
    const landscape = addEdge(
      addNode(transferLandscape(), node('crm', 'CRM')),
      edge('e9', 'crm', 'core'),
    )

    expect(nodeRemovalImpact(landscape, 'crm')).toEqual({ edgeIds: ['e9'], blockingFlows: [] })
    const removed = removeNode(landscape, 'crm')
    expect(removed.nodes.map((entry) => entry.id)).not.toContain('crm')
    expect(removed.edges.map((entry) => entry.id)).not.toContain('e9')
  })

  it('báo luồng chặn khi xoá node hoặc cạnh đang được dùng', () => {
    const landscape = transferLandscape()
    expect(nodeRemovalImpact(landscape, 'gw').blockingFlows).toEqual(['Chuyển tiền'])
    expect(edgeRemovalImpact(landscape, 'e2').blockingFlows).toEqual(['Chuyển tiền'])
    expect(edgeRemovalImpact(landscape, 'e3').blockingFlows).toEqual([])
  })

  it('sửa và xoá cạnh', () => {
    const landscape = updateEdge(transferLandscape(), 'e3', { protocol: 'MQ' })
    expect(landscape.edges.find((entry) => entry.id === 'e3')?.protocol).toBe('MQ')
    expect(removeEdge(landscape, 'e3').edges.map((entry) => entry.id)).toEqual(['e1', 'e2'])
  })

  it('upsert luồng giữ vị trí, xoá luồng', () => {
    const landscape = transferLandscape()
    const added = upsertFlow(landscape, {
      id: 'f2',
      name: 'Mở tài khoản',
      description: '',
      steps: [],
    })
    const renamed = upsertFlow(added, {
      id: 'f1',
      name: 'Chuyển tiền NH',
      description: '',
      steps: [],
    })

    expect(renamed.flows.map((flow) => flow.name)).toEqual(['Chuyển tiền NH', 'Mở tài khoản'])
    expect(removeFlow(renamed, 'f1').flows.map((flow) => flow.id)).toEqual(['f2'])
  })

  it('đổi thứ tự bước, bỏ qua chỉ số ngoài phạm vi', () => {
    const [flow] = transferLandscape().flows
    if (flow === undefined) throw new Error('fixture')

    expect(moveStep(flow, 2, 0).steps.map((step) => step.id)).toEqual(['s3', 's1', 's2'])
    expect(moveStep(flow, 0, 5)).toBe(flow)
  })
})
