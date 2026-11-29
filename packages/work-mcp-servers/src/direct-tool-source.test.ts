import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  DEFAULT_APP_SETTINGS,
  ERROR_CODES,
  NexaError,
  type FeatureFlags,
  type ToolDefinition,
} from '@nexa/shared-types'
import { testLogger } from '../../../tests/support/factories.js'
import { DirectToolSource } from './direct-tool-source.js'

const readTool: ToolDefinition = {
  name: 'sdp_get_request',
  mcpToolName: 'sdp_get_request',
  targetSystem: 'sdp',
  riskLevel: 'READ',
  description: 'Đọc một request',
  inputSchema: z.object({ request_id: z.string() }),
  jsonSchema: { type: 'object' },
  requiredFeature: 'sdpRead',
  summarizeResult: (raw) => ({ forModel: String(raw), forUser: 'Đã đọc request' }),
}

const writeTool: ToolDefinition = {
  ...readTool,
  name: 'sdp_update_request',
  mcpToolName: 'sdp_update_request',
  riskLevel: 'WRITE_HIGH',
  requiredFeature: 'sdpUpdate',
}

function source(opts: {
  connected?: boolean
  features?: Partial<FeatureFlags>
  execute?: (name: string, args: Record<string, unknown>) => Promise<string>
}) {
  const { logger, sink } = testLogger()
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const s = new DirectToolSource({
    label: 'ServiceDesk Plus',
    registry: [readTool, writeTool],
    features: () => ({ ...DEFAULT_APP_SETTINGS.features, ...opts.features }),
    isConnected: () => opts.connected ?? true,
    unavailableCode: () => ERROR_CODES.SDP_CONFIG_REQUIRED,
    execute: (definition, args) => {
      calls.push({ name: definition.name, args })
      return opts.execute?.(definition.name, args) ?? Promise.resolve('{"request":{"id":"1"}}')
    },
    targetSystemUrl: (system) => (system === 'sdp' ? 'https://sdp.example.test' : ''),
    actingAccount: (system) => (system === 'sdp' ? 'tech.one' : undefined),
    logger,
  })
  return { s, calls, sink }
}

describe('DirectToolSource', () => {
  it('chỉ công bố tool khi đã kết nối và cờ bật', () => {
    expect(
      source({})
        .s.availableTools()
        .map((d) => d.name),
    ).toEqual(['sdp_get_request', 'sdp_update_request'])
    expect(
      source({ features: { sdpUpdate: false } })
        .s.availableTools()
        .map((d) => d.name),
    ).toEqual(['sdp_get_request'])
    expect(source({ connected: false }).s.availableTools()).toEqual([])
  })

  it('chưa kết nối thì resolveCallable trả đúng mã của hệ thống, không gọi mạng', async () => {
    const { s, calls } = source({ connected: false })
    expect(() => s.resolveCallable('sdp_get_request')).toThrow(
      expect.objectContaining({ code: ERROR_CODES.SDP_CONFIG_REQUIRED }),
    )
    await expect(s.callTool('sdp_get_request', { request_id: '1' })).rejects.toMatchObject({
      code: ERROR_CODES.SDP_CONFIG_REQUIRED,
    })
    expect(calls).toEqual([])
  })

  it('tool không có định nghĩa bị từ chối', () => {
    expect(() => source({}).s.resolveCallable('sdp_delete_request')).toThrow(
      expect.objectContaining({ code: ERROR_CODES.TOOL_NOT_ALLOWED }),
    )
  })

  it('cờ tắt thì tool bị từ chối lúc chạy', async () => {
    const { s, calls } = source({ features: { sdpUpdate: false } })
    await expect(s.callTool('sdp_update_request', { request_id: '1' })).rejects.toMatchObject({
      code: ERROR_CODES.TOOL_NOT_ALLOWED,
    })
    expect(calls).toEqual([])
  })

  it('gọi executor và rút gọn kết quả bằng summarizeResult', async () => {
    const { s, calls } = source({})
    const outcome = await s.callTool('sdp_get_request', { request_id: '1' })
    expect(calls).toEqual([{ name: 'sdp_get_request', args: { request_id: '1' } }])
    expect(outcome.summary.forUser).toBe('Đã đọc request')
    expect(outcome.rawText).toBe('{"request":{"id":"1"}}')
  })

  it('giữ nguyên NexaError của executor và log mã lỗi, không log nội dung', async () => {
    const { s, sink } = source({
      execute: () =>
        Promise.reject(new NexaError(ERROR_CODES.SDP_AUTH_FAILED, { safeDetail: 'x' })),
    })
    await expect(s.callTool('sdp_get_request', { request_id: 'bí mật' })).rejects.toMatchObject({
      code: ERROR_CODES.SDP_AUTH_FAILED,
    })
    expect(JSON.stringify(sink.records)).not.toContain('bí mật')
  })

  it('validate input trả tên trường sai', () => {
    const { s } = source({})
    expect(() => s.validateInput(readTool, { request_id: 5 })).toThrow(
      expect.objectContaining({ code: ERROR_CODES.VALIDATION_FAILED }),
    )
  })

  it('canCallReadTool chỉ đúng với tool READ khi sẵn sàng', () => {
    expect(source({}).s.canCallReadTool('sdp_get_request')).toBe(true)
    expect(source({}).s.canCallReadTool('sdp_update_request')).toBe(false)
    expect(source({ connected: false }).s.canCallReadTool('sdp_get_request')).toBe(false)
  })

  it('URL đích và tài khoản hành động theo hệ thống', () => {
    const { s } = source({})
    expect(s.targetSystemUrl('sdp')).toBe('https://sdp.example.test')
    expect(s.targetSystemUrl('jira')).toBe('')
    expect(s.actingAccount('sdp')).toBe('tech.one')
  })
})
