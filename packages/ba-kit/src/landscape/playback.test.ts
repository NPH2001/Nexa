import { describe, expect, it } from 'vitest'
import { flowGaps, playbackFrame } from './playback.js'
import { transferLandscape } from './fixture.test-helper.js'

function setup() {
  const landscape = transferLandscape()
  const [flow] = landscape.flows
  if (flow === undefined) throw new Error('fixture')
  return { landscape, flow }
}

describe('playbackFrame', () => {
  it('tô sáng cạnh và hai đầu của bước request', () => {
    const { landscape, flow } = setup()
    const frame = playbackFrame(landscape, flow, 0)

    expect(frame).toMatchObject({ stepIndex: 0, fromNodeId: 'mb', toNodeId: 'gw' })
    expect(frame?.edge.id).toBe('e1')
    expect([...(frame?.flowNodeIds ?? [])].sort()).toEqual(['core', 'gw', 'mb'])
    expect([...(frame?.flowEdgeIds ?? [])].sort()).toEqual(['e1', 'e2'])
  })

  it('đảo chiều khi bước là response', () => {
    const { landscape, flow } = setup()
    expect(playbackFrame(landscape, flow, 2)).toMatchObject({ fromNodeId: 'core', toNodeId: 'gw' })
  })

  it('trả null khi ngoài phạm vi', () => {
    const { landscape, flow } = setup()
    expect(playbackFrame(landscape, flow, 3)).toBeNull()
    expect(playbackFrame(landscape, { ...flow, steps: [] }, 0)).toBeNull()
  })

  it('cùng đầu vào cho cùng kết quả', () => {
    const { landscape, flow } = setup()
    expect(playbackFrame(landscape, flow, 1)).toEqual(playbackFrame(landscape, flow, 1))
  })
})

describe('flowGaps', () => {
  it('luồng liền mạch không có khoảng đứt', () => {
    const { landscape, flow } = setup()
    expect(flowGaps(landscape, flow)).toEqual([])
  })

  it('đánh dấu bước không bắt đầu ở nơi bước trước kết thúc', () => {
    const { landscape, flow } = setup()
    const steps = [
      { id: 'a', edgeId: 'e2', direction: 'request' as const, message: 'x' },
      { id: 'b', edgeId: 'e1', direction: 'request' as const, message: 'y' },
    ]
    expect(flowGaps(landscape, { ...flow, steps })).toEqual([1])
  })
})
