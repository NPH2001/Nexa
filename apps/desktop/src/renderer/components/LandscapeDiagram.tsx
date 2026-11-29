import { useRef, useState } from 'react'
import type { Landscape, LandscapeNode, PlaybackFrame } from '@nexa/ba-kit/landscape'
import {
  NODE_GROUP_LABELS,
  NODE_HEIGHT,
  NODE_WIDTH,
  clampPosition,
  diagramBounds,
  edgeGeometry,
  edgeLabel,
  parallelOffsets,
  type Point,
} from './landscape-ui.js'

export type DiagramSelection = { readonly kind: 'node' | 'edge'; readonly id: string }

/** Bước dịch node bằng phím mũi tên, theo đơn vị của `viewBox`. */
const KEYBOARD_STEP = 16
/** Dưới ngưỡng này (đơn vị `viewBox`) thì coi là bấm chọn, không phải kéo. */
const DRAG_THRESHOLD = 4

interface DragState {
  readonly id: string
  readonly grab: Point
  readonly origin: Point
  readonly position: Point
  readonly moved: boolean
}

/**
 * Sơ đồ kiến trúc bằng SVG tự dựng (design L1). Trong chế độ phát lại (`frame` khác null), sơ đồ chỉ
 * để xem: không kéo, không chọn.
 */
export function LandscapeDiagram(props: {
  landscape: Landscape
  selection: DiagramSelection | null
  frame: PlaybackFrame | null
  onSelect: (selection: DiagramSelection) => void
  onMove: (id: string, x: number, y: number) => void
}): React.JSX.Element {
  const { landscape, frame } = props
  const svgRef = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const interactive = frame === null

  const positionOf = (node: LandscapeNode): Point =>
    drag?.id === node.id ? drag.position : { x: node.x, y: node.y }
  const placed = new Map(landscape.nodes.map((node) => [node.id, { ...node, ...positionOf(node) }]))
  const offsets = parallelOffsets(landscape.edges)
  const bounds = diagramBounds(landscape.nodes)

  const toSvgPoint = (event: React.PointerEvent): Point | null => {
    const matrix = svgRef.current?.getScreenCTM()
    if (matrix === null || matrix === undefined) return null
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    return { x: point.x, y: point.y }
  }

  const isSelected = (kind: DiagramSelection['kind'], id: string): boolean =>
    props.selection?.kind === kind && props.selection.id === id

  const nodeClass = (id: string): string => {
    const classes = ['landscape-node']
    if (isSelected('node', id)) classes.push('is-selected')
    if (frame !== null) {
      if (id === frame.fromNodeId || id === frame.toNodeId) classes.push('is-active')
      else if (!frame.flowNodeIds.has(id)) classes.push('is-dim')
    }
    return classes.join(' ')
  }

  const edgeClass = (id: string): string => {
    const classes = ['landscape-edge']
    if (isSelected('edge', id)) classes.push('is-selected')
    if (frame !== null && !frame.flowEdgeIds.has(id)) classes.push('is-dim')
    return classes.join(' ')
  }

  const activeFrom = frame === null ? undefined : placed.get(frame.fromNodeId)
  const activeTo = frame === null ? undefined : placed.get(frame.toNodeId)
  const activeGeometry =
    frame !== null && activeFrom !== undefined && activeTo !== undefined
      ? edgeGeometry(activeFrom, activeTo, offsets.get(frame.edge.id) ?? 0)
      : null

  return (
    <div className="landscape-canvas">
      <svg
        ref={svgRef}
        viewBox={`${String(bounds.x)} ${String(bounds.y)} ${String(bounds.width)} ${String(bounds.height)}`}
        width={bounds.width}
        height={bounds.height}
        role="group"
        aria-label="Sơ đồ kiến trúc hệ thống"
        className={frame === null ? 'landscape-svg' : 'landscape-svg is-playing'}
      >
        <defs>
          <marker
            id="landscape-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="8"
            markerHeight="8"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" className="landscape-arrow" />
          </marker>
          <marker
            id="landscape-arrow-active"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="8"
            markerHeight="8"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" className="landscape-arrow-active" />
          </marker>
        </defs>

        {landscape.edges.map((edge) => {
          const from = placed.get(edge.from)
          const to = placed.get(edge.to)
          if (from === undefined || to === undefined) return null
          const { start, end, label } = edgeGeometry(from, to, offsets.get(edge.id) ?? 0)
          const select = (): void => props.onSelect({ kind: 'edge', id: edge.id })
          return (
            <g
              key={edge.id}
              className={edgeClass(edge.id)}
              {...(interactive
                ? {
                    role: 'button',
                    tabIndex: 0,
                    'aria-label': `Kết nối ${edgeLabel(landscape, edge)}`,
                    'aria-pressed': isSelected('edge', edge.id),
                    onClick: select,
                    onKeyDown: (event: React.KeyboardEvent) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        select()
                      }
                    },
                  }
                : {})}
            >
              <line
                className="landscape-edge-hit"
                x1={start.x}
                y1={start.y}
                x2={end.x}
                y2={end.y}
              />
              <line
                className="landscape-edge-line"
                x1={start.x}
                y1={start.y}
                x2={end.x}
                y2={end.y}
                markerEnd="url(#landscape-arrow)"
              />
              {edge.protocol.trim() !== '' && (
                <text
                  className="landscape-edge-label"
                  x={label.x}
                  y={label.y - 6}
                  textAnchor="middle"
                >
                  {edge.protocol}
                </text>
              )}
            </g>
          )
        })}

        {activeGeometry !== null && (
          <line
            className="landscape-edge-active"
            x1={activeGeometry.start.x}
            y1={activeGeometry.start.y}
            x2={activeGeometry.end.x}
            y2={activeGeometry.end.y}
            markerEnd="url(#landscape-arrow-active)"
          />
        )}

        {landscape.nodes.map((node) => {
          const { x, y } = positionOf(node)
          const select = (): void => props.onSelect({ kind: 'node', id: node.id })
          return (
            <g
              key={node.id}
              className={nodeClass(node.id)}
              data-group={node.group}
              transform={`translate(${String(x)} ${String(y)})`}
              {...(interactive
                ? {
                    role: 'button',
                    tabIndex: 0,
                    'aria-label': `${node.name}, ${NODE_GROUP_LABELS[node.group]}`,
                    'aria-pressed': isSelected('node', node.id),
                    onPointerDown: (event: React.PointerEvent<SVGGElement>) => {
                      if (event.button !== 0) return
                      const point = toSvgPoint(event)
                      if (point === null) return
                      event.currentTarget.setPointerCapture(event.pointerId)
                      setDrag({
                        id: node.id,
                        grab: { x: point.x - x, y: point.y - y },
                        origin: { x, y },
                        position: { x, y },
                        moved: false,
                      })
                    },
                    onPointerMove: (event: React.PointerEvent<SVGGElement>) => {
                      if (drag?.id !== node.id) return
                      const point = toSvgPoint(event)
                      if (point === null) return
                      const position = clampPosition(point.x - drag.grab.x, point.y - drag.grab.y)
                      const moved =
                        drag.moved ||
                        Math.hypot(position.x - drag.origin.x, position.y - drag.origin.y) >
                          DRAG_THRESHOLD
                      setDrag({ ...drag, position, moved })
                    },
                    onPointerUp: () => {
                      if (drag?.id !== node.id) return
                      setDrag(null)
                      if (drag.moved) props.onMove(node.id, drag.position.x, drag.position.y)
                      else select()
                    },
                    onPointerCancel: () => setDrag(null),
                    onKeyDown: (event: React.KeyboardEvent) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        select()
                        return
                      }
                      const delta = ARROW_DELTAS[event.key]
                      if (delta === undefined || !isSelected('node', node.id)) return
                      event.preventDefault()
                      const next = clampPosition(x + delta.x, y + delta.y)
                      props.onMove(node.id, next.x, next.y)
                    },
                  }
                : {})}
            >
              <rect
                className="landscape-node-box"
                width={NODE_WIDTH}
                height={NODE_HEIGHT}
                rx={10}
              />
              <rect className="landscape-node-stripe" width={6} height={NODE_HEIGHT} rx={3} />
              <text className="landscape-node-name" x={16} y={24}>
                {truncate(node.name, 20)}
              </text>
              <text className="landscape-node-group" x={16} y={43}>
                {NODE_GROUP_LABELS[node.group]}
              </text>
              <title>{node.name}</title>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

const ARROW_DELTAS: Partial<Record<string, Point>> = {
  ArrowLeft: { x: -KEYBOARD_STEP, y: 0 },
  ArrowRight: { x: KEYBOARD_STEP, y: 0 },
  ArrowUp: { x: 0, y: -KEYBOARD_STEP },
  ArrowDown: { x: 0, y: KEYBOARD_STEP },
}

/** SVG không tự xuống dòng; tên dài bị cắt, tên đầy đủ nằm trong `<title>` và khung chi tiết. */
function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
