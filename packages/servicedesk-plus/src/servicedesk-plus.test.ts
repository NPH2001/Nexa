import { describe, expect, it } from 'vitest'
import {
  DEFAULT_APP_SETTINGS,
  ERROR_CODES,
  type LookupContext,
  type PreviewContext,
  type ToolDefinition,
} from '@nexa/shared-types'
import { SDP_AUTH_HEADER, SdpClient, type FetchLike } from './client.js'
import { resolveSdpTechnician } from './identify.js'
import { buildRequestSearch, buildSdpTools, createSdpExecutor } from './tools.js'

const PAT = 'sdp-pat-0123456789abcdef0123456789abcdef'
const BASE = 'https://sdp.example.test'

interface Call {
  readonly url: string
  readonly method: string
  readonly headers: Record<string, string>
  readonly body?: string
}

function fakeFetch(
  respond: (call: Call) => { status: number; body: unknown } | Error,
): FetchLike & { calls: Call[] } {
  const calls: Call[] = []
  const fn = (url: string, init: Parameters<FetchLike>[1]) => {
    const call: Call = {
      url,
      method: init.method,
      headers: init.headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
    }
    calls.push(call)
    const r = respond(call)
    if (r instanceof Error) return Promise.reject(r)
    return Promise.resolve({
      status: r.status,
      text: () => Promise.resolve(typeof r.body === 'string' ? r.body : JSON.stringify(r.body)),
    })
  }
  return Object.assign(fn, { calls })
}

const client = (fetch: FetchLike) =>
  new SdpClient({ baseUrl: BASE + '/', authToken: () => PAT, fetch })

function inputData(call: Call): unknown {
  const raw =
    call.body !== undefined
      ? new URLSearchParams(call.body).get('input_data')
      : new URL(call.url).searchParams.get('input_data')
  return raw === null ? undefined : JSON.parse(raw)
}

describe('SdpClient', () => {
  it('gửi PAT qua header authtoken, input_data trong query với GET và form body với POST', async () => {
    const fetch = fakeFetch(() => ({
      status: 200,
      body: { response_status: [{ status_code: 2000 }] },
    }))
    const c = client(fetch)
    await c.get('requests', { list_info: { row_count: 1 } })
    await c.post('requests/12/notes', { note: { description: 'x' } })

    expect(fetch.calls[0]?.url.startsWith(BASE + '/api/v3/requests?input_data=')).toBe(true)
    expect(fetch.calls[0]?.headers[SDP_AUTH_HEADER]).toBe(PAT)
    expect(inputData(fetch.calls[0]!)).toEqual({ list_info: { row_count: 1 } })
    expect(fetch.calls[1]?.method).toBe('POST')
    expect(fetch.calls[1]?.headers['content-type']).toBe('application/x-www-form-urlencoded')
    expect(inputData(fetch.calls[1]!)).toEqual({ note: { description: 'x' } })
  })

  it('HTTP 401 hoặc status_code 4002 là SDP_AUTH_FAILED', async () => {
    await expect(
      client(fakeFetch(() => ({ status: 401, body: '' }))).get('requests'),
    ).rejects.toMatchObject({
      code: ERROR_CODES.SDP_AUTH_FAILED,
    })
    const body = {
      response_status: {
        status_code: 4000,
        messages: [{ status_code: 4002, message: 'UNAUTHORISED' }],
      },
    }
    await expect(
      client(fakeFetch(() => ({ status: 400, body }))).get('requests'),
    ).rejects.toMatchObject({
      code: ERROR_CODES.SDP_AUTH_FAILED,
    })
  })

  it('HTTP 403 là lỗi quyền của thao tác, không phải lỗi PAT', async () => {
    const error = await client(fakeFetch(() => ({ status: 403, body: {} })))
      .get('requests')
      .catch((e: unknown) => e)
    expect(error).toMatchObject({ code: ERROR_CODES.UPSTREAM_UNAVAILABLE })
  })

  it('từ chối redirect thay vì đi theo nó kèm PAT', async () => {
    await expect(
      client(fakeFetch(() => ({ status: 302, body: '' }))).get('requests'),
    ).rejects.toMatchObject({
      code: ERROR_CODES.UPSTREAM_UNAVAILABLE,
      safeDetail: expect.stringContaining('redirect'),
    })
  })

  it('lỗi mạng không mang PAT trong lỗi', async () => {
    const error = await client(fakeFetch(() => new Error('ECONNRESET')))
      .get('requests')
      .catch((e: unknown) => e)
    expect(error).toMatchObject({ code: ERROR_CODES.UPSTREAM_UNAVAILABLE })
    expect(JSON.stringify(error)).not.toContain(PAT)
  })
})

describe('resolveSdpTechnician', () => {
  it('khớp login_name không phân biệt hoa thường', async () => {
    const fetch = fakeFetch(() => ({
      status: 200,
      body: { technicians: [{ id: '7', name: 'Nguyễn Văn A', login_name: 'Tech.One' }] },
    }))
    await expect(resolveSdpTechnician(client(fetch), 'tech.one')).resolves.toEqual({
      id: '7',
      name: 'Nguyễn Văn A',
    })
  })

  it('PAT hợp lệ nhưng không có technician khớp ⇒ SDP_ACCOUNT_NOT_FOUND', async () => {
    const fetch = fakeFetch(() => ({
      status: 200,
      body: { technicians: [{ id: '8', login_name: 'other' }] },
    }))
    await expect(resolveSdpTechnician(client(fetch), 'tech.one')).rejects.toMatchObject({
      code: ERROR_CODES.SDP_ACCOUNT_NOT_FOUND,
    })
  })
})

describe('danh mục tool SDP', () => {
  const registry = buildSdpTools(BASE)
  const byName = (n: string): ToolDefinition => {
    const d = registry.find((t) => t.name === n)
    if (d === undefined) throw new Error(n)
    return d
  }

  it('đúng năm tool, mức rủi ro và cờ theo D5; không có tạo/đóng/xoá ticket hay đính kèm', () => {
    expect(registry.map((d) => [d.name, d.riskLevel, d.requiredFeature])).toEqual([
      ['sdp_search_requests', 'READ', 'sdpRead'],
      ['sdp_get_request', 'READ', 'sdpRead'],
      ['sdp_list_request_notes', 'READ', 'sdpRead'],
      ['sdp_add_request_note', 'WRITE_LOW', 'sdpWrite'],
      ['sdp_update_request', 'WRITE_HIGH', 'sdpUpdate'],
    ])
    expect(registry.every((d) => d.targetSystem === 'sdp')).toBe(true)
    expect(
      registry.filter((d) => d.riskLevel !== 'READ').every((d) => d.buildPreview !== undefined),
    ).toBe(true)
    expect(Object.keys(DEFAULT_APP_SETTINGS.features)).toEqual(
      expect.arrayContaining(['sdpRead', 'sdpWrite', 'sdpUpdate']),
    )
  })

  it('request_id chỉ nhận chữ số', () => {
    expect(byName('sdp_get_request').inputSchema.safeParse({ request_id: '12' }).success).toBe(true)
    expect(
      byName('sdp_get_request').inputSchema.safeParse({ request_id: '../admin' }).success,
    ).toBe(false)
  })

  it('update chỉ mang status/priority/technician — trường khác bị loại khỏi payload', () => {
    const parsed = byName('sdp_update_request').inputSchema.parse({
      request_id: '5',
      status: 'Resolved',
      subject: 'đổi tiêu đề',
    })
    expect(parsed).toEqual({ request_id: '5', status: 'Resolved' })
  })

  it('update không có trường nào để đổi thì bị từ chối trước preview', async () => {
    const ctx = {} as PreviewContext
    await expect(
      byName('sdp_update_request').prepareWrite?.({ request_id: '5' }, ctx),
    ).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
    })
  })

  it('ghi chú mặc định chỉ nội bộ, và giá trị đó nằm trong payload được duyệt', async () => {
    const note = byName('sdp_add_request_note')
    const ctx: PreviewContext = {
      actingAccount: 'Nguyễn Văn A',
      targetSystemUrl: BASE,
      readTool: () => Promise.reject(new Error('no')),
    }
    const prepared = (await note.prepareWrite?.(
      { request_id: '5', description: 'Đã kiểm tra' },
      ctx,
    )) as Record<string, unknown>
    expect(prepared['show_to_requester']).toBe(false)
    const preview = await note.buildPreview?.(prepared, ctx)
    expect(preview?.action).toContain('chỉ nội bộ')
    expect(preview?.actingAccount).toBe('Nguyễn Văn A')
    expect(preview?.targetSystem).toBe('sdp')
  })

  it('preview update hiện trước → sau; đọc thất bại vẫn dựng được', async () => {
    const update = byName('sdp_update_request')
    const ok: PreviewContext = {
      actingAccount: 'A',
      targetSystemUrl: BASE,
      readTool: () =>
        Promise.resolve(
          JSON.stringify({ request: { id: '5', subject: 'Máy in', status: { name: 'Open' } } }),
        ),
    }
    const preview = await update.buildPreview?.({ request_id: '5', status: 'Resolved' }, ok)
    expect(preview?.changes).toEqual([{ field: 'Trạng thái', before: 'Open', after: 'Resolved' }])

    const failing: PreviewContext = { ...ok, readTool: () => Promise.reject(new Error('down')) }
    const degraded = await update.buildPreview?.({ request_id: '5', status: 'Resolved' }, failing)
    expect(degraded?.changes).toEqual([{ field: 'Trạng thái', before: null, after: 'Resolved' }])
    expect(degraded?.impactWarning).toContain('Không lấy được giá trị hiện tại')
  })

  it('lookup khi ghi chú uncertain tìm ghi chú cùng nội dung tạo sau thời điểm bắt đầu', async () => {
    const startedAt = '2026-11-29T03:00:00.000Z'
    const ctx: LookupContext = {
      actingAccount: 'A',
      startedAt,
      readTool: () =>
        Promise.resolve(
          JSON.stringify({
            notes: [
              {
                id: '1',
                description: '<p>Đã kiểm tra</p>',
                created_time: { value: String(Date.parse(startedAt) + 1_000) },
              },
              {
                id: '2',
                description: 'Đã kiểm tra',
                created_time: { value: String(Date.parse(startedAt) - 3_600_000) },
              },
            ],
          }),
        ),
    }
    const result = await byName('sdp_add_request_note').lookupResult?.(
      { request_id: '5', description: 'Đã kiểm tra' },
      ctx,
    )
    expect(result).toEqual({
      matches: [{ key: 'note 1', url: '', summary: 'Ghi chú trên request #5' }],
      inconclusive: false,
    })
  })

  it('rút gọn request: bỏ HTML khỏi mô tả, có link WorkOrder', () => {
    const summary = byName('sdp_get_request').summarizeResult?.(
      JSON.stringify({
        request: {
          id: '5',
          subject: 'Máy in',
          description: '<b>Kẹt</b> giấy',
          status: { name: 'Open' },
          udf_fields: { secret: 'x' },
        },
      }),
    )
    expect(summary?.forModel).toContain('Kẹt giấy')
    expect(summary?.forModel).not.toContain('udf_fields')
    expect(summary?.targetUrl).toBe(BASE + '/WorkOrder.do?woMode=viewWO&woID=5')
  })

  it('executor: "giao cho tôi" lọc theo technician id đã tra', async () => {
    const fetch = fakeFetch(() => ({
      status: 200,
      body: { requests: [], list_info: { has_more_rows: false } },
    }))
    const execute = createSdpExecutor({ client: client(fetch), technicianId: () => '7' })
    await execute(byName('sdp_search_requests'), { assigned_to_me: true })
    expect(inputData(fetch.calls[0]!)).toEqual(
      buildRequestSearch({ technicianId: '7', onlyOpen: true, rowCount: 25 }),
    )
  })

  it('executor: "giao cho tôi" khi chưa tra được technician ⇒ SDP_ACCOUNT_NOT_FOUND, không gọi mạng', async () => {
    const fetch = fakeFetch(() => ({ status: 200, body: {} }))
    const execute = createSdpExecutor({ client: client(fetch), technicianId: () => undefined })
    await expect(
      execute(byName('sdp_search_requests'), { assigned_to_me: true }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.SDP_ACCOUNT_NOT_FOUND,
    })
    expect(fetch.calls).toEqual([])
  })

  it('executor: update gửi đúng các trường được duyệt bằng PUT', async () => {
    const fetch = fakeFetch(() => ({ status: 200, body: { request: { id: '5' } } }))
    const execute = createSdpExecutor({ client: client(fetch), technicianId: () => '7' })
    await execute(byName('sdp_update_request'), { request_id: '5', priority: 'High' })
    expect(fetch.calls[0]?.method).toBe('PUT')
    expect(fetch.calls[0]?.url).toBe(BASE + '/api/v3/requests/5')
    expect(inputData(fetch.calls[0]!)).toEqual({ request: { priority: { name: 'High' } } })
  })
})

describe('buildRequestSearch', () => {
  it('nối điều kiện bằng AND, điều kiện đầu không có logical_operator', () => {
    expect(buildRequestSearch({ technicianId: '7', onlyOpen: true, rowCount: 50 })).toEqual({
      list_info: {
        row_count: 50,
        start_index: 1,
        sort_field: 'due_by_time',
        sort_order: 'asc',
        get_total_count: true,
        search_criteria: [
          { field: 'status.in_progress', condition: 'is', value: true },
          { field: 'technician.id', condition: 'is', value: '7', logical_operator: 'AND' },
        ],
      },
    })
  })
})
