import { describe, expect, it } from 'vitest'
import { LANDSCAPE_LIMITS, isNameTaken } from './model.js'
import { landscapeSchema, type Landscape } from './schema.js'
import { edge, node, transferLandscape } from './fixture.test-helper.js'

function messages(landscape: Landscape): string[] {
  const result = landscapeSchema.safeParse(landscape)
  return result.success ? [] : result.error.issues.map((issue) => issue.message)
}

describe('landscapeSchema', () => {
  it('nhận sơ đồ hợp lệ', () => {
    expect(messages(transferLandscape())).toEqual([])
  })

  it('từ chối tên hệ thống trùng không phân biệt hoa thường', () => {
    const landscape = { ...transferLandscape(), nodes: [node('a', 'ESB'), node('b', 'esb')] }
    expect(messages({ ...landscape, edges: [], flows: [] })).toEqual(['tên hệ thống đã tồn tại'])
  })

  it('từ chối cạnh trỏ tới node không tồn tại', () => {
    const landscape = transferLandscape()
    expect(
      messages({ ...landscape, edges: [...landscape.edges, edge('x', 'mb', 'khong-co')] }),
    ).toEqual(['đích không tồn tại'])
  })

  it('từ chối tự nối', () => {
    const landscape = transferLandscape()
    expect(
      messages({ ...landscape, edges: [...landscape.edges, edge('x', 'mb', 'mb')] }),
    ).toContain('không tự nối')
  })

  it('cho nhiều cạnh cùng cặp khi khác giao thức, từ chối khi cùng giao thức', () => {
    const landscape = transferLandscape()
    expect(
      messages({
        ...landscape,
        edges: [...landscape.edges, edge('x', 'mb', 'gw', { protocol: 'MQ' })],
      }),
    ).toEqual([])
    expect(
      messages({
        ...landscape,
        edges: [...landscape.edges, edge('x', 'mb', 'gw', { protocol: 'rest' })],
      }),
    ).toEqual(['kết nối cùng giao thức đã tồn tại'])
  })

  it('từ chối bước trỏ tới cạnh không tồn tại', () => {
    const landscape = transferLandscape()
    const [flow] = landscape.flows
    if (flow === undefined) throw new Error('fixture')
    const broken = {
      ...flow,
      steps: [{ id: 'z', edgeId: 'khong-co', direction: 'request' as const, message: 'x' }],
    }
    expect(messages({ ...landscape, flows: [broken] })).toEqual(['kết nối không tồn tại'])
  })

  it('từ chối tên luồng trùng', () => {
    const landscape = transferLandscape()
    const [flow] = landscape.flows
    if (flow === undefined) throw new Error('fixture')
    expect(
      messages({
        ...landscape,
        flows: [flow, { ...flow, id: 'f2', name: 'CHUYỂN TIỀN', steps: [] }],
      }),
    ).toEqual(['tên luồng đã tồn tại'])
  })

  it('cho lưu luồng chưa có bước', () => {
    const landscape = transferLandscape()
    expect(
      messages({ ...landscape, flows: [{ id: 'f', name: 'Mới', description: '', steps: [] }] }),
    ).toEqual([])
  })

  it('từ chối vượt giới hạn số node', () => {
    const nodes = Array.from({ length: LANDSCAPE_LIMITS.nodes + 1 }, (_, i) =>
      node(`n${String(i)}`),
    )
    expect(landscapeSchema.safeParse({ nodes, edges: [], flows: [] }).success).toBe(false)
  })

  it('từ chối id trùng', () => {
    expect(messages({ nodes: [node('a', 'A'), node('a', 'B')], edges: [], flows: [] })).toEqual([
      'id trùng: a',
    ])
  })
})

describe('isNameTaken', () => {
  it('bỏ qua chính mục đang sửa', () => {
    const nodes = [node('a', 'Core')]
    expect(isNameTaken(nodes, ' core ')).toBe(true)
    expect(isNameTaken(nodes, 'core', 'a')).toBe(false)
  })
})
