import type {
  Landscape,
  LandscapeEdge,
  LandscapeNode,
  LandscapeNodeGroup,
} from '@nexa/ba-kit/landscape'

/**
 * Hình học và nhãn của sơ đồ kiến trúc (openspec `add-system-landscape-simulator` L1, L5). Thuần,
 * không React, để test được.
 */

export const NODE_WIDTH = 168
export const NODE_HEIGHT = 56
export const CANVAS_WIDTH = 1600
export const CANVAS_HEIGHT = 1200
const GRID_GAP_X = 40
const GRID_GAP_Y = 48
/** Khoảng cách giữa các cạnh song song cùng một cặp node. */
const PARALLEL_SPACING = 16

export const NODE_GROUP_LABELS: Record<LandscapeNodeGroup, string> = {
  channel: 'Kênh',
  integration: 'Tích hợp',
  core: 'Core',
  payment: 'Thanh toán',
  card: 'Thẻ',
  external: 'Bên ngoài',
  data: 'Dữ liệu',
  other: 'Khác',
}

export interface Point {
  readonly x: number
  readonly y: number
}

export function nodeCenter(node: Pick<LandscapeNode, 'x' | 'y'>): Point {
  return { x: node.x + NODE_WIDTH / 2, y: node.y + NODE_HEIGHT / 2 }
}

/** Giữ node nằm trọn trong khung vẽ. */
export function clampPosition(x: number, y: number): Point {
  return {
    x: Math.round(Math.min(Math.max(x, 0), CANVAS_WIDTH - NODE_WIDTH)),
    y: Math.round(Math.min(Math.max(y, 0), CANVAS_HEIGHT - NODE_HEIGHT)),
  }
}

function overlaps(a: Point, b: Point): boolean {
  return (
    Math.abs(a.x - b.x) < NODE_WIDTH + GRID_GAP_X / 2 &&
    Math.abs(a.y - b.y) < NODE_HEIGHT + GRID_GAP_Y / 2
  )
}

/** Ô lưới trống đầu tiên, quét từng hàng từ góc trên trái. Hết chỗ thì xếp chồng ở góc. */
export function freePosition(nodes: readonly Pick<LandscapeNode, 'x' | 'y'>[]): Point {
  const stepX = NODE_WIDTH + GRID_GAP_X
  const stepY = NODE_HEIGHT + GRID_GAP_Y
  for (let y = GRID_GAP_Y / 2; y + NODE_HEIGHT <= CANVAS_HEIGHT; y += stepY) {
    for (let x = GRID_GAP_X / 2; x + NODE_WIDTH <= CANVAS_WIDTH; x += stepX) {
      const candidate = { x, y }
      if (!nodes.some((node) => overlaps(node, candidate))) return candidate
    }
  }
  return { x: GRID_GAP_X / 2, y: GRID_GAP_Y / 2 }
}

export interface Bounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

const BOUNDS_PADDING = 48
const MIN_BOUNDS = { width: 640, height: 320 }

/**
 * `viewBox` ôm vừa các node (theo vị trí đã lưu) cộng lề, để sơ đồ co vừa khung thay vì hiện một
 * góc của khung vẽ 1600×1200. Không tính vị trí đang kéo: đổi `viewBox` giữa lúc kéo làm node nhảy.
 */
export function diagramBounds(nodes: readonly Pick<LandscapeNode, 'x' | 'y'>[]): Bounds {
  if (nodes.length === 0) return { x: 0, y: 0, ...MIN_BOUNDS }
  const minX = Math.min(...nodes.map((node) => node.x)) - BOUNDS_PADDING
  const minY = Math.min(...nodes.map((node) => node.y)) - BOUNDS_PADDING
  const maxX = Math.max(...nodes.map((node) => node.x)) + NODE_WIDTH + BOUNDS_PADDING
  const maxY = Math.max(...nodes.map((node) => node.y)) + NODE_HEIGHT + BOUNDS_PADDING
  return {
    x: minX,
    y: minY,
    width: Math.max(maxX - minX, MIN_BOUNDS.width),
    height: Math.max(maxY - minY, MIN_BOUNDS.height),
  }
}

/** Điểm trên viền hình chữ nhật node, theo hướng từ tâm tới `toward`. */
export function borderPoint(center: Point, toward: Point): Point {
  const dx = toward.x - center.x
  const dy = toward.y - center.y
  if (dx === 0 && dy === 0) return center
  const scale = Math.min(
    dx === 0 ? Number.POSITIVE_INFINITY : NODE_WIDTH / 2 / Math.abs(dx),
    dy === 0 ? Number.POSITIVE_INFINITY : NODE_HEIGHT / 2 / Math.abs(dy),
  )
  return { x: center.x + dx * scale, y: center.y + dy * scale }
}

/**
 * Độ lệch vuông góc của từng cạnh để các cạnh cùng cặp node (kể cả ngược chiều) không chồng nhau.
 * Giá trị là bội của `PARALLEL_SPACING`, đối xứng quanh 0.
 */
export function parallelOffsets(
  edges: readonly Pick<LandscapeEdge, 'id' | 'from' | 'to'>[],
): Map<string, number> {
  const groups = new Map<string, string[]>()
  for (const edge of edges) {
    const key = edge.from < edge.to ? `${edge.from}|${edge.to}` : `${edge.to}|${edge.from}`
    groups.set(key, [...(groups.get(key) ?? []), edge.id])
  }
  const offsets = new Map<string, number>()
  for (const ids of groups.values()) {
    ids.forEach((id, index) => offsets.set(id, (index - (ids.length - 1) / 2) * PARALLEL_SPACING))
  }
  return offsets
}

export interface EdgeGeometry {
  readonly start: Point
  readonly end: Point
  readonly label: Point
}

/**
 * Đoạn thẳng từ viền node nguồn tới viền node đích, dịch song song `offset`. Hướng dịch tính theo
 * cặp id đã sắp xếp, nên A→B và B→A dịch về hai phía khác nhau với cùng một offset dương/âm.
 */
export function edgeGeometry(
  from: Pick<LandscapeNode, 'id' | 'x' | 'y'>,
  to: Pick<LandscapeNode, 'id' | 'x' | 'y'>,
  offset: number,
): EdgeGeometry {
  const [first, second] = from.id < to.id ? [from, to] : [to, from]
  const a = nodeCenter(first)
  const b = nodeCenter(second)
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const shift = { x: (-(b.y - a.y) / length) * offset, y: ((b.x - a.x) / length) * offset }

  const fromCenter = nodeCenter(from)
  const toCenter = nodeCenter(to)
  const shiftedFrom = { x: fromCenter.x + shift.x, y: fromCenter.y + shift.y }
  const shiftedTo = { x: toCenter.x + shift.x, y: toCenter.y + shift.y }
  const start = borderPoint(shiftedFrom, shiftedTo)
  const end = borderPoint(shiftedTo, shiftedFrom)
  return { start, end, label: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } }
}

/** "Mobile Banking → API Gateway · REST" — nhãn đọc được của một kết nối. */
export function edgeLabel(landscape: Landscape, edge: LandscapeEdge): string {
  const names = new Map(landscape.nodes.map((node) => [node.id, node.name]))
  const route = `${names.get(edge.from) ?? '?'} → ${names.get(edge.to) ?? '?'}`
  return edge.protocol.trim() === '' ? route : `${route} · ${edge.protocol.trim()}`
}
