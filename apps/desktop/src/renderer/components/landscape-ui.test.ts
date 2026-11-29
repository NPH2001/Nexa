import { describe, expect, it } from 'vitest'
import type { Landscape } from '@nexa/ba-kit/landscape'
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  NODE_HEIGHT,
  NODE_WIDTH,
  borderPoint,
  clampPosition,
  diagramBounds,
  edgeGeometry,
  edgeLabel,
  freePosition,
  parallelOffsets,
} from './landscape-ui.js'

describe('landscape-ui', () => {
  it('điểm viền nằm trên cạnh phải khi hướng sang phải', () => {
    expect(borderPoint({ x: 100, y: 100 }, { x: 500, y: 100 })).toEqual({
      x: 100 + NODE_WIDTH / 2,
      y: 100,
    })
    expect(borderPoint({ x: 100, y: 100 }, { x: 100, y: 500 })).toEqual({
      x: 100,
      y: 100 + NODE_HEIGHT / 2,
    })
  })

  it('cạnh nối hai node nằm ngang đi từ viền phải tới viền trái', () => {
    const geometry = edgeGeometry({ id: 'a', x: 0, y: 0 }, { id: 'b', x: 400, y: 0 }, 0)
    expect(geometry.start).toEqual({ x: NODE_WIDTH, y: NODE_HEIGHT / 2 })
    expect(geometry.end).toEqual({ x: 400, y: NODE_HEIGHT / 2 })
  })

  it('cạnh song song và ngược chiều được lệch khác nhau', () => {
    const offsets = parallelOffsets([
      { id: 'e1', from: 'a', to: 'b' },
      { id: 'e2', from: 'b', to: 'a' },
      { id: 'e3', from: 'a', to: 'c' },
    ])
    expect(offsets.get('e1')).toBe(-8)
    expect(offsets.get('e2')).toBe(8)
    expect(offsets.get('e3')).toBe(0)

    const a = { id: 'a', x: 0, y: 0 }
    const b = { id: 'b', x: 400, y: 0 }
    expect(edgeGeometry(a, b, -8).start.y).not.toBe(edgeGeometry(b, a, 8).end.y)
  })

  it('chọn ô trống đầu tiên và tránh node đã có', () => {
    const first = freePosition([])
    const second = freePosition([first])
    expect(second.y).toBe(first.y)
    expect(second.x).toBeGreaterThan(first.x + NODE_WIDTH)
  })

  it('giữ node trong khung vẽ', () => {
    expect(clampPosition(-50, 99_999)).toEqual({
      x: 0,
      y: CANVAS_HEIGHT - NODE_HEIGHT,
    })
    expect(clampPosition(CANVAS_WIDTH, 10).x).toBe(CANVAS_WIDTH - NODE_WIDTH)
  })

  it('nhãn kết nối gồm hai đầu và giao thức', () => {
    const landscape: Landscape = {
      nodes: [
        { id: 'a', name: 'Mobile', group: 'channel', description: '', x: 0, y: 0 },
        { id: 'b', name: 'Gateway', group: 'integration', description: '', x: 0, y: 0 },
      ],
      edges: [],
      flows: [],
    }
    const edge = { id: 'e', from: 'a', to: 'b', protocol: ' REST ', description: '' }
    expect(edgeLabel(landscape, edge)).toBe('Mobile → Gateway · REST')
    expect(edgeLabel(landscape, { ...edge, protocol: '' })).toBe('Mobile → Gateway')
  })

  it('khung nhìn ôm vừa các node kèm lề, có kích thước tối thiểu', () => {
    expect(diagramBounds([])).toEqual({ x: 0, y: 0, width: 640, height: 320 })
    const bounds = diagramBounds([
      { x: 100, y: 100 },
      { x: 1000, y: 500 },
    ])
    expect(bounds).toEqual({
      x: 52,
      y: 52,
      width: 1000 + NODE_WIDTH + 48 - 52,
      height: 500 + NODE_HEIGHT + 48 - 52,
    })
  })
})
