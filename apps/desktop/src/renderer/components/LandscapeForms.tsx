import { useState } from 'react'
import {
  LANDSCAPE_LIMITS,
  NODE_GROUPS,
  flowGaps,
  isNameTaken,
  isSameConnection,
  moveStep,
  stepEndpoints,
  type FlowStep,
  type Landscape,
  type LandscapeEdge,
  type LandscapeNode,
  type LandscapeNodeGroup,
  type StepDirection,
  type TransactionFlow,
} from '@nexa/ba-kit/landscape'
import { NODE_GROUP_LABELS, edgeLabel } from './landscape-ui.js'

/** Lỗi tại ô nhập: hiện ngay dưới ô và nối với ô qua `aria-describedby`. */
function FieldError(props: { id: string; message: string | null }): React.JSX.Element | null {
  if (props.message === null) return null
  return (
    <span id={props.id} className="field-error">
      {props.message}
    </span>
  )
}

export interface NodeValues {
  readonly name: string
  readonly group: LandscapeNodeGroup
  readonly description: string
}

export function NodeForm(props: {
  landscape: Landscape
  node: LandscapeNode | null
  onSave: (values: NodeValues) => void
  onDelete: (() => void) | null
  onCancel: () => void
}): React.JSX.Element {
  const [name, setName] = useState(props.node?.name ?? '')
  const [group, setGroup] = useState<LandscapeNodeGroup>(props.node?.group ?? 'core')
  const [description, setDescription] = useState(props.node?.description ?? '')
  const nameTaken = isNameTaken(props.landscape.nodes, name, props.node?.id)
  const canSave = name.trim() !== '' && !nameTaken

  return (
    <form
      className="landscape-form"
      aria-label={props.node === null ? 'Thêm hệ thống' : `Sửa hệ thống ${props.node.name}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (!canSave) return
        props.onSave({ name: name.trim(), group, description: description.trim() })
      }}
    >
      <h3>{props.node === null ? 'Thêm hệ thống' : 'Hệ thống'}</h3>
      <label className="field">
        <span>Tên</span>
        <input
          className="input"
          value={name}
          maxLength={LANDSCAPE_LIMITS.name}
          placeholder="Ví dụ: Core T24"
          aria-invalid={nameTaken}
          aria-describedby="landscape-node-name-error"
          autoFocus={props.node === null}
          onChange={(event) => setName(event.target.value)}
        />
        <FieldError
          id="landscape-node-name-error"
          message={nameTaken ? 'Đã có hệ thống tên này.' : null}
        />
      </label>
      <label className="field">
        <span>Nhóm</span>
        <select
          className="input"
          aria-label="Nhóm"
          value={group}
          onChange={(event) => setGroup(event.target.value as LandscapeNodeGroup)}
        >
          {NODE_GROUPS.map((value) => (
            <option key={value} value={value}>
              {NODE_GROUP_LABELS[value]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Mô tả</span>
        <textarea
          className="input"
          rows={3}
          value={description}
          maxLength={LANDSCAPE_LIMITS.description}
          placeholder="Vai trò của hệ thống, ai vận hành"
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <FormActions
        saveLabel={props.node === null ? 'Thêm' : 'Lưu'}
        canSave={canSave}
        onCancel={props.onCancel}
        onDelete={props.onDelete}
        deleteLabel="Xoá hệ thống"
      />
    </form>
  )
}

export interface EdgeValues {
  readonly from: string
  readonly to: string
  readonly protocol: string
  readonly description: string
}

export function EdgeForm(props: {
  landscape: Landscape
  edge: LandscapeEdge | null
  onSave: (values: EdgeValues) => void
  onDelete: (() => void) | null
  onCancel: () => void
}): React.JSX.Element {
  const { landscape, edge } = props
  const [from, setFrom] = useState(edge?.from ?? '')
  const [to, setTo] = useState(edge?.to ?? '')
  const [protocol, setProtocol] = useState(edge?.protocol ?? '')
  const [description, setDescription] = useState(edge?.description ?? '')

  const selfLoop = from !== '' && from === to
  const duplicate =
    from !== '' &&
    to !== '' &&
    landscape.edges.some(
      (other) => other.id !== edge?.id && isSameConnection(other, { from, to, protocol }),
    )
  const endpointError = selfLoop ? 'Nguồn và đích phải là hai hệ thống khác nhau.' : null
  const protocolError = duplicate ? 'Đã có kết nối này với cùng giao thức.' : null
  const canSave = from !== '' && to !== '' && !selfLoop && !duplicate

  return (
    <form
      className="landscape-form"
      aria-label={edge === null ? 'Thêm kết nối' : `Sửa kết nối ${edgeLabel(landscape, edge)}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (!canSave) return
        props.onSave({ from, to, protocol: protocol.trim(), description: description.trim() })
      }}
    >
      <h3>{edge === null ? 'Thêm kết nối' : 'Kết nối'}</h3>
      {edge === null ? (
        <>
          <NodeSelect label="Từ hệ thống" nodes={landscape.nodes} value={from} onChange={setFrom} />
          <NodeSelect label="Tới hệ thống" nodes={landscape.nodes} value={to} onChange={setTo} />
          <FieldError id="landscape-edge-endpoint-error" message={endpointError} />
        </>
      ) : (
        <p className="landscape-route">{edgeLabel(landscape, { ...edge, protocol: '' })}</p>
      )}
      <label className="field">
        <span>Giao thức</span>
        <input
          className="input"
          value={protocol}
          maxLength={LANDSCAPE_LIMITS.protocol}
          placeholder="REST, SOAP, ISO 8583, MQ, file…"
          aria-invalid={duplicate}
          aria-describedby="landscape-edge-protocol-error"
          onChange={(event) => setProtocol(event.target.value)}
        />
        <FieldError id="landscape-edge-protocol-error" message={protocolError} />
      </label>
      <label className="field">
        <span>Mô tả</span>
        <textarea
          className="input"
          rows={3}
          value={description}
          maxLength={LANDSCAPE_LIMITS.description}
          placeholder="Dữ liệu trao đổi, đồng bộ hay bất đồng bộ"
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <FormActions
        saveLabel={edge === null ? 'Thêm' : 'Lưu'}
        canSave={canSave}
        onCancel={props.onCancel}
        onDelete={props.onDelete}
        deleteLabel="Xoá kết nối"
      />
    </form>
  )
}

function NodeSelect(props: {
  label: string
  nodes: readonly LandscapeNode[]
  value: string
  onChange: (id: string) => void
}): React.JSX.Element {
  return (
    <label className="field">
      <span>{props.label}</span>
      <select
        className="input"
        aria-label={props.label}
        value={props.value}
        aria-describedby="landscape-edge-endpoint-error"
        onChange={(event) => props.onChange(event.target.value)}
      >
        <option value="">Chọn hệ thống</option>
        {props.nodes.map((node) => (
          <option key={node.id} value={node.id}>
            {node.name}
          </option>
        ))}
      </select>
    </label>
  )
}

function FormActions(props: {
  saveLabel: string
  canSave: boolean
  onCancel: () => void
  onDelete: (() => void) | null
  deleteLabel: string
}): React.JSX.Element {
  return (
    <div className="actions">
      <button type="submit" className="btn btn-primary" disabled={!props.canSave}>
        {props.saveLabel}
      </button>
      <button type="button" className="btn" onClick={props.onCancel}>
        Đóng
      </button>
      {props.onDelete !== null && (
        <button type="button" className="btn btn-danger" onClick={props.onDelete}>
          {props.deleteLabel}
        </button>
      )}
    </div>
  )
}

const DIRECTION_LABELS: Record<StepDirection, string> = {
  request: 'Gửi đi',
  response: 'Trả lời',
}

/** Kết nối hợp lý cho bước mới: đi tiếp từ nơi bước trước kết thúc, nếu có. */
function suggestedEdge(
  landscape: Landscape,
  steps: readonly FlowStep[],
): LandscapeEdge | undefined {
  const last = steps[steps.length - 1]
  const lastEdge = landscape.edges.find((edge) => edge.id === last?.edgeId)
  if (last === undefined || lastEdge === undefined) return landscape.edges[0]
  const end = stepEndpoints(lastEdge, last).toNodeId
  return landscape.edges.find((edge) => edge.from === end) ?? landscape.edges[0]
}

export function FlowEditor(props: {
  landscape: Landscape
  flow: TransactionFlow | null
  onSave: (flow: TransactionFlow) => void
  onDelete: (() => void) | null
  onCancel: () => void
}): React.JSX.Element {
  const { landscape } = props
  const [draft, setDraft] = useState<TransactionFlow>(
    () => props.flow ?? { id: crypto.randomUUID(), name: '', description: '', steps: [] },
  )
  const nameTaken = isNameTaken(landscape.flows, draft.name, draft.id)
  const gaps = new Set(flowGaps(landscape, draft))
  const canSave =
    draft.name.trim() !== '' &&
    !nameTaken &&
    draft.steps.every((step) => step.message.trim() !== '')
  const canAddStep = landscape.edges.length > 0 && draft.steps.length < LANDSCAPE_LIMITS.steps

  const setSteps = (steps: FlowStep[]): void => setDraft({ ...draft, steps })
  const updateStep = (index: number, patch: Partial<FlowStep>): void =>
    setSteps(draft.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)))

  return (
    <form
      className="landscape-form"
      aria-label={props.flow === null ? 'Tạo luồng giao dịch' : `Sửa luồng ${props.flow.name}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (!canSave) return
        props.onSave({
          ...draft,
          name: draft.name.trim(),
          description: draft.description.trim(),
          steps: draft.steps.map((step) => ({ ...step, message: step.message.trim() })),
        })
      }}
    >
      <h3>{props.flow === null ? 'Tạo luồng giao dịch' : 'Luồng giao dịch'}</h3>
      <label className="field">
        <span>Tên luồng</span>
        <input
          className="input"
          value={draft.name}
          maxLength={LANDSCAPE_LIMITS.name}
          placeholder="Ví dụ: Chuyển tiền liên ngân hàng"
          aria-invalid={nameTaken}
          aria-describedby="landscape-flow-name-error"
          autoFocus={props.flow === null}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
        <FieldError
          id="landscape-flow-name-error"
          message={nameTaken ? 'Đã có luồng tên này.' : null}
        />
      </label>
      <label className="field">
        <span>Mô tả</span>
        <textarea
          className="input"
          rows={2}
          value={draft.description}
          maxLength={LANDSCAPE_LIMITS.description}
          onChange={(event) => setDraft({ ...draft, description: event.target.value })}
        />
      </label>

      <ol className="landscape-steps">
        {draft.steps.map((step, index) => (
          <li key={step.id} className="landscape-step">
            <div className="landscape-step-row">
              <span className="landscape-step-number">{index + 1}</span>
              <select
                className="input"
                aria-label={`Kết nối của bước ${String(index + 1)}`}
                value={step.edgeId}
                onChange={(event) => updateStep(index, { edgeId: event.target.value })}
              >
                {landscape.edges.map((edge) => (
                  <option key={edge.id} value={edge.id}>
                    {edgeLabel(landscape, edge)}
                  </option>
                ))}
              </select>
              <select
                className="input"
                aria-label={`Chiều của bước ${String(index + 1)}`}
                value={step.direction}
                onChange={(event) =>
                  updateStep(index, { direction: event.target.value as StepDirection })
                }
              >
                {(Object.keys(DIRECTION_LABELS) as StepDirection[]).map((direction) => (
                  <option key={direction} value={direction}>
                    {DIRECTION_LABELS[direction]}
                  </option>
                ))}
              </select>
            </div>
            <input
              className="input"
              aria-label={`Message của bước ${String(index + 1)}`}
              placeholder="Message/API — ví dụ: POST /transfers"
              value={step.message}
              maxLength={LANDSCAPE_LIMITS.message}
              onChange={(event) => updateStep(index, { message: event.target.value })}
            />
            {gaps.has(index) && (
              <span className="field-warning">Không bắt đầu từ nơi bước {index} kết thúc.</span>
            )}
            <div className="actions">
              <button
                type="button"
                className="btn btn-small"
                disabled={index === 0}
                aria-label={`Đưa bước ${String(index + 1)} lên`}
                onClick={() => setDraft(moveStep(draft, index, index - 1))}
              >
                Lên
              </button>
              <button
                type="button"
                className="btn btn-small"
                disabled={index === draft.steps.length - 1}
                aria-label={`Đưa bước ${String(index + 1)} xuống`}
                onClick={() => setDraft(moveStep(draft, index, index + 1))}
              >
                Xuống
              </button>
              <button
                type="button"
                className="btn btn-small"
                aria-label={`Bỏ bước ${String(index + 1)}`}
                onClick={() => setSteps(draft.steps.filter((_, i) => i !== index))}
              >
                Bỏ
              </button>
            </div>
          </li>
        ))}
      </ol>
      {landscape.edges.length === 0 ? (
        <p className="muted small">Cần ít nhất một kết nối trên sơ đồ để thêm bước.</p>
      ) : (
        <button
          type="button"
          className="btn btn-small"
          disabled={!canAddStep}
          onClick={() => {
            const edge = suggestedEdge(landscape, draft.steps)
            if (edge === undefined) return
            setSteps([
              ...draft.steps,
              { id: crypto.randomUUID(), edgeId: edge.id, direction: 'request', message: '' },
            ])
          }}
        >
          Thêm bước
        </button>
      )}

      <FormActions
        saveLabel={props.flow === null ? 'Tạo luồng' : 'Lưu'}
        canSave={canSave}
        onCancel={props.onCancel}
        onDelete={props.onDelete}
        deleteLabel="Xoá luồng"
      />
    </form>
  )
}
