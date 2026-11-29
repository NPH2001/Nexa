import {
  stepEndpoints,
  type Landscape,
  type PlaybackFrame,
  type TransactionFlow,
} from '@nexa/ba-kit/landscape'

/**
 * Khung phát lại luồng (spec `transaction-flow-playback`). Danh sách bước là biểu diễn tuyến tính
 * của luồng cho người không nhìn sơ đồ; bước hiện tại được đọc lên qua `aria-live`.
 */
export function LandscapePlayback(props: {
  landscape: Landscape
  flow: TransactionFlow
  frame: PlaybackFrame
  playing: boolean
  onStep: (index: number) => void
  onTogglePlay: () => void
  onExit: () => void
}): React.JSX.Element {
  const { landscape, flow, frame } = props
  const names = new Map(landscape.nodes.map((node) => [node.id, node.name]))
  const edges = new Map(landscape.edges.map((edge) => [edge.id, edge]))
  const total = flow.steps.length
  const isFirst = frame.stepIndex === 0
  const isLast = frame.stepIndex === total - 1
  const route = `${names.get(frame.fromNodeId) ?? '?'} → ${names.get(frame.toNodeId) ?? '?'}`

  return (
    <section className="landscape-playback" aria-labelledby="landscape-playback-heading">
      <h3 id="landscape-playback-heading">{flow.name}</h3>
      <div className="landscape-playback-current" aria-live="polite">
        <strong>
          Bước {frame.stepIndex + 1} / {total}
        </strong>
        <span className="landscape-route">{route}</span>
        {frame.edge.protocol.trim() !== '' && <span className="tag">{frame.edge.protocol}</span>}
        <p className="landscape-message">{frame.step.message}</p>
      </div>

      <div className="actions">
        <button
          type="button"
          className="btn btn-small"
          disabled={isFirst}
          onClick={() => props.onStep(frame.stepIndex - 1)}
        >
          Bước trước
        </button>
        <button
          type="button"
          className="btn btn-small btn-primary"
          disabled={isLast && !props.playing}
          onClick={props.onTogglePlay}
        >
          {props.playing ? 'Tạm dừng' : 'Chạy'}
        </button>
        <button
          type="button"
          className="btn btn-small"
          disabled={isLast}
          onClick={() => props.onStep(frame.stepIndex + 1)}
        >
          Bước sau
        </button>
        <button type="button" className="btn btn-small" onClick={props.onExit}>
          Thoát
        </button>
      </div>
      <p className="muted small">Phím ← → để chuyển bước, Esc để thoát.</p>

      <ol className="landscape-playback-steps">
        {flow.steps.map((step, index) => {
          const edge = edges.get(step.edgeId)
          const ends = edge === undefined ? null : stepEndpoints(edge, step)
          return (
            <li key={step.id}>
              <button
                type="button"
                className="landscape-playback-step"
                aria-current={index === frame.stepIndex ? 'step' : undefined}
                onClick={() => props.onStep(index)}
              >
                <span className="landscape-step-number">{index + 1}</span>
                <span>
                  {ends === null
                    ? '?'
                    : `${names.get(ends.fromNodeId) ?? '?'} → ${names.get(ends.toNodeId) ?? '?'}`}
                  <span className="muted small"> · {step.message}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
