import {
  ERROR_CODES,
  NexaError,
  type FeatureFlags,
  type LookupContext,
  type PreviewChange,
  type PreviewContext,
  type RiskLevel,
  type ToolDefinition,
  type ToolPreview,
  type ToolResultSummary,
  type UncertainLookupResult,
} from '@nexa/shared-types'
import {
  asRecord,
  parseJsonish,
  summarizeModelText,
  truncateField,
} from '@nexa/atlassian-mcp-manager'
import {
  bool,
  clipText,
  htmlToText,
  int,
  paramsJsonSchema,
  paramsSchema,
  req,
  str,
  type DirectToolExecutor,
  type ParamTable,
} from '@nexa/work-mcp-servers'
import type { SdpClient } from './client.js'

/** Thứ executor cần lúc chạy: client đã có PAT, và id technician tra được lúc kiểm tra kết nối. */
export interface SdpToolContext {
  readonly client: SdpClient
  readonly technicianId: () => string | undefined
}

interface SdpToolSpec {
  readonly name: string
  readonly risk: RiskLevel
  readonly flag: keyof FeatureFlags
  readonly description: string
  readonly params: ParamTable
  readonly run: (ctx: SdpToolContext, args: Record<string, unknown>) => Promise<unknown>
  readonly summarize: (raw: unknown, baseUrl: string) => ToolResultSummary
  readonly prepareWrite?: ToolDefinition['prepareWrite']
  readonly buildPreview?: ToolDefinition['buildPreview']
  readonly lookupResult?: ToolDefinition['lookupResult']
}

const REQUEST_ID = req(
  str('Id request ServiceDesk Plus (chỉ gồm chữ số)', { max: 20, pattern: '\\d+' }),
)
const MAX_DESCRIPTION_CHARS = 4_000
const MAX_NOTE_CHARS = 1_500
/** Trần ghi chú do model soạn — chặn nhồi cả tài liệu vào một ghi chú. */
const MAX_NOTE_INPUT = 5_000

/** Link web của một request. `WorkOrder.do` có ở mọi bản on-prem và tự chuyển sang giao diện mới. */
export function sdpRequestUrl(baseUrl: string, id: unknown): string | undefined {
  const value = String(id ?? '')
  if (!/^\d+$/.test(value)) return undefined
  return `${baseUrl.replace(/\/+$/, '')}/WorkOrder.do?woMode=viewWO&woID=${value}`
}

// ── Rút gọn kết quả ──────────────────────────────────────────────────────

function nameOf(value: unknown): string | null {
  const record = asRecord(value)
  if (record === null) return typeof value === 'string' && value !== '' ? value : null
  const n = record['name'] ?? record['display_value'] ?? record['value']
  return n === undefined || n === null || n === '' ? null : String(n)
}

function displayTime(value: unknown): string | null {
  const display = asRecord(value)?.['display_value']
  return display === undefined || display === null ? null : String(display)
}

/** Field của request mà model cần — bỏ phần còn lại (udf, template, site…) để đỡ token. */
export function compactRequest(raw: unknown, withDescription: boolean): Record<string, unknown> {
  const r = asRecord(raw) ?? {}
  const description = typeof r['description'] === 'string' ? htmlToText(r['description']) : null
  return {
    id: r['id'] ?? null,
    subject: r['subject'] ?? null,
    status: nameOf(r['status']),
    priority: nameOf(r['priority']),
    technician: nameOf(r['technician']),
    requester: nameOf(r['requester']),
    group: nameOf(r['group']),
    due_by: displayTime(r['due_by_time']),
    created: displayTime(r['created_time']),
    ...(withDescription && description !== null
      ? { description: clipText(description, MAX_DESCRIPTION_CHARS) }
      : {}),
  }
}

function compactNote(raw: unknown): Record<string, unknown> {
  const n = asRecord(raw) ?? {}
  const description = typeof n['description'] === 'string' ? htmlToText(n['description']) : ''
  return {
    id: n['id'] ?? null,
    created_by: nameOf(n['created_by']),
    created: displayTime(n['created_time']),
    show_to_requester: n['show_to_requester'] ?? null,
    description: clipText(description, MAX_NOTE_CHARS),
  }
}

/** Đọc `list_info` của SDP: còn trang sau không, và tổng số (khi server trả). */
export function sdpListInfo(body: Record<string, unknown>): {
  hasMore: boolean
  total: number | null
} {
  const info = asRecord(body['list_info'])
  const total = Number(info?.['total_count'])
  return { hasMore: info?.['has_more_rows'] === true, total: Number.isFinite(total) ? total : null }
}

function summarizeRequestList(raw: unknown): ToolResultSummary {
  const body = parseJsonish(raw) ?? {}
  const requests = Array.isArray(body['requests']) ? body['requests'] : []
  const { hasMore, total } = sdpListInfo(body)
  const compact = requests.map((r) => compactRequest(r, false))
  const header = `Tìm thấy ${String(total ?? compact.length)} request; trang này có ${String(compact.length)}.`
  return {
    ...summarizeModelText(`${header}\n${JSON.stringify(compact)}`),
    forUser: header,
    ...(hasMore
      ? {
          incomplete: true,
          completenessNote: 'Còn request ở trang sau; gọi tiếp với start_index lớn hơn để xem đủ.',
        }
      : {}),
  }
}

function summarizeRequest(raw: unknown, baseUrl: string): ToolResultSummary {
  const body = parseJsonish(raw) ?? {}
  const request = compactRequest(body['request'], true)
  const url = sdpRequestUrl(baseUrl, request['id'])
  return {
    ...summarizeModelText(JSON.stringify(request)),
    forUser: `Request #${String(request['id'])} — ${String(request['subject'] ?? '')}`,
    targetKey: `#${String(request['id'])}`,
    ...(url !== undefined ? { targetUrl: url } : {}),
  }
}

function summarizeNotes(raw: unknown): ToolResultSummary {
  const body = parseJsonish(raw) ?? {}
  const notes = (Array.isArray(body['notes']) ? body['notes'] : []).map(compactNote)
  return {
    ...summarizeModelText(JSON.stringify(notes)),
    forUser: `${String(notes.length)} ghi chú`,
  }
}

function summarizeNoteAdded(raw: unknown): ToolResultSummary {
  const note = compactNote((parseJsonish(raw) ?? {})['note'])
  return { forModel: JSON.stringify(note), forUser: 'Đã thêm ghi chú' }
}

// ── Truy vấn ─────────────────────────────────────────────────────────────

function requirePath(id: unknown): string {
  const value = String(id ?? '')
  if (!/^\d+$/.test(value)) {
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, { safeDetail: 'request_id must be digits' })
  }
  return value
}

/**
 * `input_data` tìm request. Dùng chung cho tool chat và bản tin, để hai bên không lệch nhau.
 *
 * `status.in_progress` là cờ "chưa đóng" của chính trạng thái trong SDP, nên không phải liệt kê tên
 * trạng thái — tên khác nhau giữa các tổ chức (cùng lý do bản tin Redmine dùng `status: open`).
 */
export function buildRequestSearch(opts: {
  readonly technicianId?: string
  readonly onlyOpen: boolean
  readonly subjectContains?: string
  readonly rowCount: number
  readonly startIndex?: number
}): Record<string, unknown> {
  const criteria: Record<string, unknown>[] = []
  if (opts.onlyOpen) criteria.push({ field: 'status.in_progress', condition: 'is', value: true })
  if (opts.technicianId !== undefined) {
    criteria.push({ field: 'technician.id', condition: 'is', value: opts.technicianId })
  }
  if (opts.subjectContains !== undefined && opts.subjectContains !== '') {
    criteria.push({ field: 'subject', condition: 'contains', value: opts.subjectContains })
  }
  return {
    list_info: {
      row_count: opts.rowCount,
      start_index: opts.startIndex ?? 1,
      sort_field: 'due_by_time',
      sort_order: 'asc',
      get_total_count: true,
      ...(criteria.length > 0
        ? {
            search_criteria: criteria.map((c, i) =>
              i === 0 ? c : { ...c, logical_operator: 'AND' },
            ),
          }
        : {}),
    },
  }
}

function technicianOrThrow(ctx: SdpToolContext): string {
  const id = ctx.technicianId()
  if (id === undefined) {
    throw new NexaError(ERROR_CODES.SDP_ACCOUNT_NOT_FOUND, {
      safeDetail: 'technician id unknown; run connection test first',
    })
  }
  return id
}

// ── Danh mục ─────────────────────────────────────────────────────────────

const UPDATE_FIELDS = ['status', 'priority', 'technician'] as const

function hasUpdate(
  record: Record<string, unknown>,
  field: (typeof UPDATE_FIELDS)[number],
): boolean {
  return typeof record[field] === 'string' && record[field] !== ''
}

const SPECS: readonly SdpToolSpec[] = [
  {
    name: 'sdp_search_requests',
    risk: 'READ',
    flag: 'sdpRead',
    description:
      'Tìm request (ticket) trên ServiceDesk Plus, sắp theo hạn xử lý. Mặc định chỉ lấy request đang mở.',
    params: {
      subject_contains: str('Lọc theo một phần tiêu đề', { max: 200 }),
      assigned_to_me: bool('Chỉ request đang giao cho tôi'),
      include_closed: bool('Lấy cả request đã đóng/hoàn tất'),
      row_count: int('Số request tối đa (mặc định 25)', { min: 1, max: 100 }),
      start_index: int('Bắt đầu từ request thứ mấy (phân trang, từ 1)', { min: 1 }),
    },
    run: (ctx, args) =>
      ctx.client.get(
        'requests',
        buildRequestSearch({
          ...(args['assigned_to_me'] === true ? { technicianId: technicianOrThrow(ctx) } : {}),
          onlyOpen: args['include_closed'] !== true,
          ...(typeof args['subject_contains'] === 'string'
            ? { subjectContains: args['subject_contains'] }
            : {}),
          rowCount: typeof args['row_count'] === 'number' ? args['row_count'] : 25,
          ...(typeof args['start_index'] === 'number' ? { startIndex: args['start_index'] } : {}),
        }),
      ),
    summarize: (raw) => summarizeRequestList(raw),
  },
  {
    name: 'sdp_get_request',
    risk: 'READ',
    flag: 'sdpRead',
    description: 'Đọc một request ServiceDesk Plus theo id: trạng thái, người xử lý, hạn, mô tả.',
    params: { request_id: REQUEST_ID },
    run: (ctx, args) => ctx.client.get(`requests/${requirePath(args['request_id'])}`),
    summarize: summarizeRequest,
  },
  {
    name: 'sdp_list_request_notes',
    risk: 'READ',
    flag: 'sdpRead',
    description: 'Liệt kê ghi chú của một request ServiceDesk Plus.',
    params: { request_id: REQUEST_ID },
    run: (ctx, args) => ctx.client.get(`requests/${requirePath(args['request_id'])}/notes`),
    summarize: (raw) => summarizeNotes(raw),
  },
  {
    name: 'sdp_add_request_note',
    risk: 'WRITE_LOW',
    flag: 'sdpWrite',
    description:
      'Thêm ghi chú vào một request ServiceDesk Plus. Mặc định ghi chú chỉ nội bộ (không hiện cho người yêu cầu).',
    params: {
      request_id: REQUEST_ID,
      description: req(str('Nội dung ghi chú (text thuần)', { max: MAX_NOTE_INPUT })),
      show_to_requester: bool('true = người yêu cầu cũng thấy ghi chú (mặc định false)'),
    },
    // Chốt giá trị mặc định VÀO payload được duyệt: người dùng xác nhận đúng thứ sẽ gửi đi.
    prepareWrite: (input) => {
      const record = input as Record<string, unknown>
      return Promise.resolve({ ...record, show_to_requester: record['show_to_requester'] === true })
    },
    run: (ctx, args) =>
      ctx.client.post(`requests/${requirePath(args['request_id'])}/notes`, {
        note: {
          description: String(args['description']),
          show_to_requester: args['show_to_requester'] === true,
        },
      }),
    summarize: (raw) => summarizeNoteAdded(raw),
    buildPreview: (input, ctx) =>
      Promise.resolve(previewAddNote(input as Record<string, unknown>, ctx)),
    lookupResult: (input, ctx) => lookupNote(input as Record<string, unknown>, ctx),
  },
  {
    name: 'sdp_update_request',
    risk: 'WRITE_HIGH',
    flag: 'sdpUpdate',
    description:
      'Đổi trạng thái, mức ưu tiên hoặc người xử lý (technician) của một request ServiceDesk Plus. Giá trị là TÊN hiển thị trong SDP.',
    params: {
      request_id: REQUEST_ID,
      status: str('Tên trạng thái mới, ví dụ "In Progress", "Resolved"', { max: 100 }),
      priority: str('Tên mức ưu tiên mới, ví dụ "High"', { max: 100 }),
      technician: str('Tên technician mới', { max: 200 }),
    },
    prepareWrite: (input) => {
      const record = input as Record<string, unknown>
      if (!UPDATE_FIELDS.some((f) => hasUpdate(record, f))) {
        return Promise.reject(
          new NexaError(ERROR_CODES.VALIDATION_FAILED, {
            safeDetail: 'sdp_update_request needs at least one of status, priority, technician',
          }),
        )
      }
      return Promise.resolve(input)
    },
    run: (ctx, args) =>
      ctx.client.put(`requests/${requirePath(args['request_id'])}`, {
        request: Object.fromEntries(
          UPDATE_FIELDS.filter((f) => hasUpdate(args, f)).map((f) => [
            f,
            { name: String(args[f]) },
          ]),
        ),
      }),
    summarize: summarizeRequest,
    buildPreview: (input, ctx) => previewUpdate(input as Record<string, unknown>, ctx),
    lookupResult: (input, ctx) => lookupUpdate(input as Record<string, unknown>, ctx),
  },
]

export function buildSdpTools(baseUrl: string): ToolDefinition[] {
  return SPECS.map((spec) => ({
    name: spec.name,
    mcpToolName: spec.name,
    targetSystem: 'sdp' as const,
    riskLevel: spec.risk,
    description: spec.description,
    inputSchema: paramsSchema(spec.params),
    jsonSchema: paramsJsonSchema(spec.params),
    requiredFeature: spec.flag,
    summarizeResult: (raw: unknown) => spec.summarize(raw, baseUrl),
    ...(spec.prepareWrite !== undefined ? { prepareWrite: spec.prepareWrite } : {}),
    ...(spec.buildPreview !== undefined ? { buildPreview: spec.buildPreview } : {}),
    ...(spec.lookupResult !== undefined ? { lookupResult: spec.lookupResult } : {}),
  }))
}

/** Executor cho `DirectToolSource`: tra spec theo tên, chạy, trả JSON dạng text. */
export function createSdpExecutor(ctx: SdpToolContext): DirectToolExecutor {
  return async (definition, args) => {
    const spec = SPECS.find((s) => s.name === definition.name)
    if (spec === undefined) {
      throw new NexaError(ERROR_CODES.TOOL_NOT_ALLOWED, {
        safeDetail: `"${definition.name}" is not an SDP tool`,
      })
    }
    return JSON.stringify(await spec.run(ctx, args))
  }
}

// ── Preview ──────────────────────────────────────────────────────────────

function basePreview(
  ctx: PreviewContext,
  toolName: string,
  riskLevel: RiskLevel,
): Pick<
  ToolPreview,
  'toolName' | 'targetSystem' | 'targetSystemUrl' | 'actingAccount' | 'riskLevel'
> {
  return {
    toolName,
    targetSystem: 'sdp',
    targetSystemUrl: ctx.targetSystemUrl,
    actingAccount: ctx.actingAccount,
    riskLevel,
  }
}

function previewAddNote(input: Record<string, unknown>, ctx: PreviewContext): ToolPreview {
  const visible = input['show_to_requester'] === true
  const id = String(input['request_id'])
  const text = String(input['description'] ?? '')
  return {
    ...basePreview(ctx, 'sdp_add_request_note', 'WRITE_LOW'),
    action: `Thêm ghi chú ${visible ? 'HIỆN CHO NGƯỜI YÊU CẦU' : 'chỉ nội bộ'} vào request #${id}`,
    payloadFields: [
      { label: 'Request', value: `#${id}` },
      truncateField('Nội dung', text),
      { label: 'Hiển thị cho người yêu cầu', value: visible ? 'Có' : 'Không' },
    ],
    changes: [{ field: `Ghi chú trên #${id}`, before: null, after: text }],
    impactWarning: visible
      ? 'Người yêu cầu sẽ thấy ghi chú này và có thể nhận email thông báo. Nexa không tự xoá được ghi chú đã thêm.'
      : 'Ghi chú chỉ hiện với technician. Nexa không tự xoá được ghi chú đã thêm.',
    reversible: false,
  }
}

const UPDATE_LABELS: Readonly<Record<(typeof UPDATE_FIELDS)[number], string>> = {
  status: 'Trạng thái',
  priority: 'Mức ưu tiên',
  technician: 'Người xử lý',
}

/**
 * Đọc request trước để hiện "trước → sau" từng trường (§10.2 mục 5, B4). Đọc thất bại thì preview
 * vẫn dựng được, chỉ không có cột "trước".
 */
async function previewUpdate(
  input: Record<string, unknown>,
  ctx: PreviewContext,
): Promise<ToolPreview> {
  const id = String(input['request_id'])
  let current: Record<string, unknown> | null
  try {
    const raw = await ctx.readTool('sdp_get_request', { request_id: id })
    const request = asRecord(parseJsonish(raw)?.['request'])
    current = request === null ? null : compactRequest(request, false)
  } catch {
    current = null
  }
  const changes: PreviewChange[] = UPDATE_FIELDS.filter((f) => hasUpdate(input, f)).map((f) => ({
    field: UPDATE_LABELS[f],
    before: current === null ? null : String(current[f] ?? '(trống)'),
    after: String(input[f]),
  }))
  const subject = current === null ? '' : String(current['subject'] ?? '')
  return {
    ...basePreview(ctx, 'sdp_update_request', 'WRITE_HIGH'),
    action: `Cập nhật request #${id}${subject === '' ? '' : ` — ${subject}`}`,
    payloadFields: changes.map((c) => ({ label: c.field, value: c.after })),
    changes,
    impactWarning:
      (current === null ? 'Không lấy được giá trị hiện tại của request. ' : '') +
      'Thay đổi có hiệu lực ngay, có thể gửi thông báo cho người yêu cầu và kích hoạt quy tắc SLA của SDP.',
    reversible: true,
    beforeValuesMayBeStale: current !== null,
  }
}

// ── Tra cứu khi kết quả `uncertain` ──────────────────────────────────────

async function lookupNote(
  input: Record<string, unknown>,
  ctx: LookupContext,
): Promise<UncertainLookupResult> {
  try {
    const raw = await ctx.readTool('sdp_list_request_notes', { request_id: input['request_id'] })
    const notes = parseJsonish(raw)?.['notes']
    if (!Array.isArray(notes)) return { matches: [], inconclusive: true }
    const since = new Date(ctx.startedAt).getTime() - 5 * 60_000
    const wanted = htmlToText(String(input['description'] ?? ''))
    const found = notes
      .map((n) => asRecord(n) ?? {})
      .filter((n) => {
        const created = Number(asRecord(n['created_time'])?.['value'])
        const text = typeof n['description'] === 'string' ? htmlToText(n['description']) : ''
        return Number.isFinite(created) && created >= since && text === wanted
      })
    return {
      matches: found.map((n) => ({
        key: `note ${String(n['id'] ?? '')}`,
        url: '',
        summary: `Ghi chú trên request #${String(input['request_id'])}`,
      })),
      inconclusive: false,
    }
  } catch {
    return { matches: [], inconclusive: true }
  }
}

async function lookupUpdate(
  input: Record<string, unknown>,
  ctx: LookupContext,
): Promise<UncertainLookupResult> {
  try {
    const raw = await ctx.readTool('sdp_get_request', { request_id: input['request_id'] })
    const request = asRecord(parseJsonish(raw)?.['request'])
    if (request === null) return { matches: [], inconclusive: true }
    const current = compactRequest(request, false)
    const applied = UPDATE_FIELDS.filter((f) => hasUpdate(input, f)).every(
      (f) => String(current[f] ?? '').toLowerCase() === String(input[f]).toLowerCase(),
    )
    return {
      matches: applied
        ? [
            {
              key: `#${String(input['request_id'])}`,
              url: '',
              summary: 'Request đã mang giá trị mới',
            },
          ]
        : [],
      inconclusive: false,
    }
  } catch {
    return { matches: [], inconclusive: true }
  }
}
