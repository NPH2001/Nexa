import { useCallback, useEffect, useState } from 'react'
import {
  LANDSCAPE_LIMITS,
  addEdge,
  addNode,
  edgeRemovalImpact,
  moveNode,
  nodeRemovalImpact,
  playbackFrame,
  removeEdge,
  removeFlow,
  removeNode,
  updateEdge,
  updateNode,
  upsertFlow,
  type Landscape,
} from '@nexa/ba-kit/landscape'
import { api } from '../bridge.js'
import { DestructiveActionDialog } from './DestructiveActionDialog.js'
import { LandscapeDiagram, type DiagramSelection } from './LandscapeDiagram.js'
import { EdgeForm, FlowEditor, NodeForm } from './LandscapeForms.js'
import { LandscapePlayback } from './LandscapePlayback.js'
import { EmptyState, InlineError, LoadingSkeleton } from './StateBlocks.js'
import type { Toast } from './Toasts.js'
import { freePosition } from './landscape-ui.js'

/** Thời gian mỗi bước khi tự chạy (spec `transaction-flow-playback`). */
const AUTOPLAY_MS = 2_000

type Panel =
  | { readonly kind: 'flows' }
  | { readonly kind: 'new-node' }
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'new-edge' }
  | { readonly kind: 'edge'; readonly id: string }
  | { readonly kind: 'flow'; readonly id: string | null }
  | { readonly kind: 'playback'; readonly flowId: string; readonly stepIndex: number }

interface PendingDelete {
  readonly title: string
  readonly description: string
  readonly apply: (landscape: Landscape) => Landscape
}

const FLOWS: Panel = { kind: 'flows' }

/**
 * Tab **Kiến trúc** của Nghiệp vụ (openspec `add-system-landscape-simulator`): sơ đồ hệ thống do
 * người dùng tự khai và phát lại luồng giao dịch. Mọi phép sửa là hàm thuần của `ba-kit`; IPC chỉ
 * lưu trọn sơ đồ (design L4).
 */
export function LandscapeTab(props: {
  onError: (error: unknown, fallback: string) => void
  onToast: (toast: Omit<Toast, 'id'>) => void
}): React.JSX.Element {
  const { onError, onToast } = props
  const [landscape, setLandscape] = useState<Landscape | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [panel, setPanel] = useState<Panel>(FLOWS)
  const [playing, setPlaying] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoadError(false)
    try {
      setLandscape(await api.ba.landscape.get())
    } catch (error) {
      setLoadError(true)
      onError(error, 'Không tải được sơ đồ kiến trúc.')
    }
  }, [onError])

  useEffect(() => {
    void load()
  }, [load])

  const persist = useCallback(
    async (next: Landscape): Promise<void> => {
      setLandscape(next)
      try {
        await api.ba.landscape.save(next)
        setSaveFailed(false)
      } catch (error) {
        // Giữ sơ đồ trên màn hình để người dùng lưu lại được.
        setSaveFailed(true)
        onError(error, 'Không lưu được sơ đồ kiến trúc.')
      }
    },
    [onError],
  )

  const playbackFlow =
    panel.kind === 'playback'
      ? landscape?.flows.find((flow) => flow.id === panel.flowId)
      : undefined
  const frame =
    panel.kind === 'playback' && landscape !== null && playbackFlow !== undefined
      ? playbackFrame(landscape, playbackFlow, panel.stepIndex)
      : null
  const stepCount = playbackFlow?.steps.length ?? 0

  const goToStep = useCallback(
    (index: number, keepPlaying = false): void => {
      if (!keepPlaying) setPlaying(false)
      setPanel((current) =>
        current.kind === 'playback' && index >= 0 && index < stepCount
          ? { ...current, stepIndex: index }
          : current,
      )
    },
    [stepCount],
  )

  const exitPlayback = useCallback((): void => {
    setPlaying(false)
    setPanel(FLOWS)
  }, [])

  // Tự chạy: mỗi bước một nhịp, dừng ở bước cuối.
  const stepIndex = panel.kind === 'playback' ? panel.stepIndex : -1
  useEffect(() => {
    if (!playing) return
    if (stepIndex >= stepCount - 1) {
      setPlaying(false)
      return
    }
    const timer = window.setTimeout(() => goToStep(stepIndex + 1, true), AUTOPLAY_MS)
    return () => window.clearTimeout(timer)
  }, [playing, stepIndex, stepCount, goToStep])

  // Phím tắt của chế độ phát lại; bỏ qua khi đang gõ trong ô nhập.
  const inPlayback = panel.kind === 'playback'
  useEffect(() => {
    if (!inPlayback) return
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select')) return
      if (event.key === 'ArrowRight') goToStep(stepIndex + 1)
      else if (event.key === 'ArrowLeft') goToStep(stepIndex - 1)
      else if (event.key === 'Escape') exitPlayback()
      else return
      event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [inPlayback, stepIndex, goToStep, exitPlayback])

  if (landscape === null) {
    return loadError ? (
      <InlineError title="Không tải được sơ đồ kiến trúc." onRetry={() => void load()} />
    ) : (
      <LoadingSkeleton label="Đang tải sơ đồ kiến trúc…" rows={4} />
    )
  }

  const selection: DiagramSelection | null =
    panel.kind === 'node' || panel.kind === 'edge' ? { kind: panel.kind, id: panel.id } : null
  const atNodeLimit = landscape.nodes.length >= LANDSCAPE_LIMITS.nodes
  const atEdgeLimit = landscape.edges.length >= LANDSCAPE_LIMITS.edges

  const askDeleteNode = (id: string): void => {
    const node = landscape.nodes.find((entry) => entry.id === id)
    if (node === undefined) return
    const impact = nodeRemovalImpact(landscape, id)
    if (impact.blockingFlows.length > 0) {
      onToast({
        kind: 'warning',
        title: `Không xoá được "${node.name}".`,
        detail: `Hệ thống đang được dùng trong luồng: ${impact.blockingFlows.join(', ')}.`,
      })
      return
    }
    const count = impact.edgeIds.length
    setPendingDelete({
      title: `Xoá hệ thống "${node.name}"?`,
      description:
        count > 0
          ? `${String(count)} kết nối của hệ thống này cũng bị xoá. Không hoàn tác được.`
          : 'Không hoàn tác được.',
      apply: (current) => removeNode(current, id),
    })
  }

  const askDeleteEdge = (id: string): void => {
    const impact = edgeRemovalImpact(landscape, id)
    if (impact.blockingFlows.length > 0) {
      onToast({
        kind: 'warning',
        title: 'Không xoá được kết nối.',
        detail: `Kết nối đang được dùng trong luồng: ${impact.blockingFlows.join(', ')}.`,
      })
      return
    }
    setPendingDelete({
      title: 'Xoá kết nối?',
      description: 'Không hoàn tác được.',
      apply: (current) => removeEdge(current, id),
    })
  }

  const askDeleteFlow = (id: string): void => {
    const flow = landscape.flows.find((entry) => entry.id === id)
    if (flow === undefined) return
    setPendingDelete({
      title: `Xoá luồng "${flow.name}"?`,
      description: 'Sơ đồ giữ nguyên, chỉ luồng này bị xoá. Không hoàn tác được.',
      apply: (current) => removeFlow(current, id),
    })
  }

  const flowList = (
    <FlowList
      landscape={landscape}
      onPlay={(flowId) => {
        setPlaying(false)
        setPanel({ kind: 'playback', flowId, stepIndex: 0 })
      }}
      onEdit={(id) => setPanel({ kind: 'flow', id })}
    />
  )

  const renderPanel = (): React.JSX.Element => {
    switch (panel.kind) {
      case 'new-node':
        return (
          <NodeForm
            landscape={landscape}
            node={null}
            onCancel={() => setPanel(FLOWS)}
            onDelete={null}
            onSave={(values) => {
              const id = crypto.randomUUID()
              void persist(addNode(landscape, { id, ...values, ...freePosition(landscape.nodes) }))
              setPanel({ kind: 'node', id })
            }}
          />
        )
      case 'node': {
        const node = landscape.nodes.find((entry) => entry.id === panel.id)
        if (node === undefined) return flowList
        return (
          <NodeForm
            key={node.id}
            landscape={landscape}
            node={node}
            onCancel={() => setPanel(FLOWS)}
            onDelete={() => askDeleteNode(node.id)}
            onSave={(values) => {
              void persist(updateNode(landscape, node.id, values))
              onToast({ kind: 'success', title: 'Đã lưu hệ thống.' })
            }}
          />
        )
      }
      case 'new-edge':
        return (
          <EdgeForm
            landscape={landscape}
            edge={null}
            onCancel={() => setPanel(FLOWS)}
            onDelete={null}
            onSave={(values) => {
              const id = crypto.randomUUID()
              void persist(addEdge(landscape, { id, ...values }))
              setPanel({ kind: 'edge', id })
            }}
          />
        )
      case 'edge': {
        const edge = landscape.edges.find((entry) => entry.id === panel.id)
        if (edge === undefined) return flowList
        return (
          <EdgeForm
            key={edge.id}
            landscape={landscape}
            edge={edge}
            onCancel={() => setPanel(FLOWS)}
            onDelete={() => askDeleteEdge(edge.id)}
            onSave={(values) => {
              void persist(
                updateEdge(landscape, edge.id, {
                  protocol: values.protocol,
                  description: values.description,
                }),
              )
              onToast({ kind: 'success', title: 'Đã lưu kết nối.' })
            }}
          />
        )
      }
      case 'flow': {
        const flow =
          panel.id === null
            ? null
            : (landscape.flows.find((entry) => entry.id === panel.id) ?? null)
        return (
          <FlowEditor
            key={panel.id ?? 'new'}
            landscape={landscape}
            flow={flow}
            onCancel={() => setPanel(FLOWS)}
            onDelete={flow === null ? null : () => askDeleteFlow(flow.id)}
            onSave={(next) => {
              void persist(upsertFlow(landscape, next))
              setPanel(FLOWS)
              onToast({ kind: 'success', title: `Đã lưu luồng "${next.name}".` })
            }}
          />
        )
      }
      case 'playback':
        if (playbackFlow === undefined || frame === null) return flowList
        return (
          <LandscapePlayback
            landscape={landscape}
            flow={playbackFlow}
            frame={frame}
            playing={playing}
            onStep={(index) => goToStep(index)}
            onTogglePlay={() => setPlaying((value) => !value)}
            onExit={exitPlayback}
          />
        )
      case 'flows':
        return flowList
    }
  }

  return (
    <div className="landscape">
      <div className="landscape-toolbar">
        <button
          type="button"
          className="btn btn-small"
          disabled={atNodeLimit || inPlayback}
          onClick={() => setPanel({ kind: 'new-node' })}
        >
          Thêm hệ thống
        </button>
        <button
          type="button"
          className="btn btn-small"
          disabled={landscape.nodes.length < 2 || atEdgeLimit || inPlayback}
          title={landscape.nodes.length < 2 ? 'Cần ít nhất hai hệ thống' : undefined}
          onClick={() => setPanel({ kind: 'new-edge' })}
        >
          Thêm kết nối
        </button>
        {atNodeLimit && (
          <span className="muted small">Đã đạt tối đa {LANDSCAPE_LIMITS.nodes} hệ thống.</span>
        )}
        {atEdgeLimit && (
          <span className="muted small">Đã đạt tối đa {LANDSCAPE_LIMITS.edges} kết nối.</span>
        )}
      </div>

      {saveFailed && (
        <InlineError
          title="Thay đổi gần nhất chưa được lưu."
          detail="Sơ đồ trên màn hình vẫn còn nguyên."
          retryLabel="Lưu lại"
          onRetry={() => void persist(landscape)}
        />
      )}

      <div className="landscape-layout">
        {landscape.nodes.length === 0 ? (
          <EmptyState
            title="Chưa có hệ thống nào"
            action={{ label: 'Thêm hệ thống', onClick: () => setPanel({ kind: 'new-node' }) }}
          >
            Khai báo các hệ thống — kênh, lớp tích hợp, core, thanh toán — rồi nối chúng bằng kết
            nối để thấy bức tranh tổng thể.
          </EmptyState>
        ) : (
          <LandscapeDiagram
            landscape={landscape}
            selection={selection}
            frame={frame}
            onSelect={(next) => setPanel({ kind: next.kind, id: next.id })}
            onMove={(id, x, y) => void persist(moveNode(landscape, id, x, y))}
          />
        )}
        <aside className="landscape-side">{renderPanel()}</aside>
      </div>

      {pendingDelete !== null && (
        <DestructiveActionDialog
          title={pendingDelete.title}
          description={pendingDelete.description}
          confirmLabel="Xoá"
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            void persist(pendingDelete.apply(landscape))
            setPendingDelete(null)
            setPanel(FLOWS)
          }}
        />
      )}
    </div>
  )
}

function FlowList(props: {
  landscape: Landscape
  onPlay: (flowId: string) => void
  onEdit: (flowId: string | null) => void
}): React.JSX.Element {
  const { landscape } = props
  const atFlowLimit = landscape.flows.length >= LANDSCAPE_LIMITS.flows
  return (
    <section className="landscape-flows" aria-labelledby="landscape-flows-heading">
      <h3 id="landscape-flows-heading">Luồng giao dịch</h3>
      {landscape.flows.length === 0 ? (
        <p className="muted small">
          Luồng là chuỗi bước đi qua các kết nối — ví dụ chuyển tiền đi từ Mobile Banking qua
          Gateway tới Core.
        </p>
      ) : (
        <ul className="ba-list">
          {landscape.flows.map((flow) => (
            <li key={flow.id} className="ba-card">
              <div>
                <span className="ba-title">{flow.name}</span>
                <span className="muted small"> · {flow.steps.length} bước</span>
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-small btn-primary"
                  disabled={flow.steps.length === 0}
                  title={flow.steps.length === 0 ? 'Luồng chưa có bước nào' : undefined}
                  aria-label={`Phát lại ${flow.name}`}
                  onClick={() => props.onPlay(flow.id)}
                >
                  Phát lại
                </button>
                <button
                  type="button"
                  className="btn btn-small"
                  aria-label={`Sửa ${flow.name}`}
                  onClick={() => props.onEdit(flow.id)}
                >
                  Sửa
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="btn btn-small"
        disabled={atFlowLimit}
        onClick={() => props.onEdit(null)}
      >
        Tạo luồng
      </button>
      {atFlowLimit && <p className="muted small">Đã đạt tối đa {LANDSCAPE_LIMITS.flows} luồng.</p>}
    </section>
  )
}
