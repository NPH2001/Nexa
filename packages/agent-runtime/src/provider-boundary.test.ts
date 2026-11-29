import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { DEFAULT_APP_SETTINGS, ERROR_CODES, type ToolDefinition } from '@nexa/shared-types'
import { DirectToolSource } from '@nexa/work-mcp-servers'
import {
  AgentRuntime,
  ConfirmationGuard,
  McpToolRouter,
  OperationTracker,
  type ToolCallSink,
} from './index.js'
import { testLogger } from '../../../tests/support/factories.js'
import { FakeLlmClient, type ScriptedTurn } from '../../../tests/support/fake-llm.js'

/**
 * Ranh giới provider của openspec `connect-microsoft-365-and-sdp` (D9): nội dung mail, chat và
 * ticket chỉ tới provider nội bộ — tool của chúng không có trong khối `tools` của provider ngoài,
 * và bị từ chối nếu model đoán tên.
 */
const sdpRead: ToolDefinition = {
  name: 'sdp_get_request',
  mcpToolName: 'sdp_get_request',
  targetSystem: 'sdp',
  riskLevel: 'READ',
  description: 'Đọc một request',
  inputSchema: z.object({ request_id: z.string() }),
  jsonSchema: { type: 'object', properties: { request_id: { type: 'string' } } },
  requiredFeature: 'sdpRead',
}

const sink: ToolCallSink = { begin: () => 'tc_0', update: () => undefined }

function harness(script: readonly ScriptedTurn[], provider: 'litellm' | 'openai') {
  const { logger } = testLogger()
  const executed: string[] = []
  const sdp = new DirectToolSource({
    label: 'ServiceDesk Plus',
    registry: [sdpRead],
    features: () => DEFAULT_APP_SETTINGS.features,
    isConnected: () => true,
    unavailableCode: () => ERROR_CODES.SDP_CONFIG_REQUIRED,
    execute: (definition) => {
      executed.push(definition.name)
      return Promise.resolve('{"request":{"id":"1","subject":"Máy in hỏng"}}')
    },
    targetSystemUrl: () => 'https://sdp.example.test',
    actingAccount: () => 'tech.one',
    logger,
  })
  const llm = new FakeLlmClient(script)
  const guard = new ConfirmationGuard({ logger })
  const runtime = new AgentRuntime({
    llm: llm.asClient(),
    mcp: new McpToolRouter(() => [{ label: 'ServiceDesk Plus', source: sdp }]),
    guard,
    tracker: new OperationTracker(logger),
    logger,
    settings: () => DEFAULT_APP_SETTINGS,
    actingAccount: () => 'jira.user',
    jiraBaseUrl: () => '',
    confluenceBaseUrl: () => '',
    requestConfirmation: () => Promise.resolve('cancelled' as const),
  })
  const run = () =>
    runtime.runTurn({
      requestId: 'req_test',
      conversationId: '00000000-0000-4000-8000-000000000001',
      modelId: 'model-a',
      modelProvider: provider,
      contextWindowTokens: 128_000,
      history: [{ role: 'user', content: 'Request SDP số 1 nói gì?' }],
      emit: () => undefined,
      toolCalls: sink,
    })
  return { run, llm, executed }
}

const toolNames = (llm: FakeLlmClient, turn: number): string[] =>
  (llm.requests[turn]?.tools ?? []).map((t) => t.function.name)

describe('ranh giới provider cho Outlook/Teams/SDP (D9)', () => {
  it('provider nội bộ thấy và gọi được tool SDP', async () => {
    const h = harness(
      [{ toolCalls: [{ name: 'sdp_get_request', args: { request_id: '1' } }] }, { text: 'Xong' }],
      'litellm',
    )
    await h.run()
    expect(toolNames(h.llm, 0)).toContain('sdp_get_request')
    expect(h.executed).toEqual(['sdp_get_request'])
  })

  it('provider ngoài không thấy tool SDP trong khối tools', async () => {
    const h = harness([{ text: 'Không có công cụ' }], 'openai')
    await h.run()
    expect(toolNames(h.llm, 0)).not.toContain('sdp_get_request')
  })

  it('provider ngoài đoán tên tool vẫn bị từ chối, không request nào tới SDP', async () => {
    const h = harness(
      [{ toolCalls: [{ name: 'sdp_get_request', args: { request_id: '1' } }] }, { text: 'Xin lỗi' }],
      'openai',
    )
    await h.run()
    expect(h.executed).toEqual([])
    const toolMessage = h.llm.requests[1]?.messages.find((m) => m.role === 'tool')
    expect(String(toolMessage?.content)).toContain('model nội bộ')
  })
})
