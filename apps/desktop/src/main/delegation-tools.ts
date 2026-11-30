import { z } from 'zod'
import type {
  Agent,
  LocalToolDefinition,
  LocalToolRegistry,
  ToolPreset,
  ToolResultSummary,
} from '@nexa/shared-types'
import { delegationCeiling } from '@nexa/agent-runtime'

export const DELEGATE_TOOL = 'nexa_giao_viec_agent'
export const MAX_DELEGATIONS_PER_TURN = 3
export const MAX_DELEGATE_RESULT_CHARS = 8_000

/**
 * Tool cho phép agent giao một việc cho agent đã liên kết (openspec `add-agent-delegation`).
 *
 * File này quyết định agent nào được giao, với trần nào, bao nhiêu lần — nhưng không biết `AgentRuntime`.
 * Việc chạy lượt con do host bơm vào qua `run`, và host là nơi bảo đảm lượt con chỉ đọc (D3, D7).
 */
export interface DelegationToolDeps {
  /** Trần của agent cha. */
  readonly parentCeiling: ToolPreset
  /** Agent liên kết đang active, cùng profile. Rỗng ⇒ không có tool. */
  readonly delegates: readonly Agent[]
  /** Chạy một lượt con và trả câu trả lời cuối của nó. */
  readonly run: (delegate: Agent, task: string, ceiling: ToolPreset) => Promise<string>
}

const inputSchema = z.object({
  agent_id: z.string().trim().min(1).max(100),
  task: z.string().trim().min(1).max(4_000),
})
type DelegateInput = z.infer<typeof inputSchema>

// Hằng số: tên, mô tả và schema không phụ thuộc agent nào được liên kết, để khối `tools` chỉ có
// thêm đúng một biến thể bật/tắt (ADR 0009, D2). Danh sách agent nằm trong system prompt.
const JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    agent_id: {
      type: 'string',
      description: 'Id của agent được giao việc, lấy từ danh sách agent liên kết trong hướng dẫn.',
    },
    task: {
      type: 'string',
      description:
        'Mô tả đầy đủ việc cần làm. Agent kia KHÔNG thấy hội thoại này, nên hãy ghi mọi thông tin nó cần. Tối đa 4000 ký tự.',
    },
  },
  required: ['agent_id', 'task'],
  additionalProperties: false,
}

const DESCRIPTION =
  'Giao một việc tra cứu hoặc phân tích cho một agent đã liên kết và nhận lại câu trả lời của nó. Agent đó chỉ đọc được dữ liệu, không thay đổi được gì. Chỉ dùng khi việc khớp với vai trò của agent đó.'

export function createDelegationToolRegistry(deps: DelegationToolDeps): LocalToolRegistry | null {
  if (deps.delegates.length === 0) return null
  // Registry dựng theo từng lượt, nên bộ đếm này chính là hạn mức mỗi lượt cha (D6).
  let used = 0

  const tool: LocalToolDefinition<DelegateInput> = {
    kind: 'local',
    name: DELEGATE_TOOL,
    riskLevel: 'READ',
    description: DESCRIPTION,
    inputSchema,
    jsonSchema: JSON_SCHEMA,
    execute: async (input) => {
      const delegate = deps.delegates.find((agent) => agent.id === input.agent_id)
      if (delegate === undefined) {
        return refused(
          'Không có agent liên kết với id này. Hãy dùng id trong danh sách được liệt kê.',
        )
      }
      const ceiling = delegationCeiling(deps.parentCeiling, delegate.toolCeiling)
      if (ceiling === null) {
        return refused(
          `Không giao được cho "${delegate.name}": phạm vi công cụ của hai agent không có phần chung. Hãy tự làm hoặc nói rõ với người dùng.`,
        )
      }
      if (used >= MAX_DELEGATIONS_PER_TURN) {
        return refused(
          `Đã giao việc ${String(MAX_DELEGATIONS_PER_TURN)} lần trong lượt này. Hãy trả lời bằng kết quả đã có.`,
        )
      }
      used++

      const answer = await deps.run(delegate, input.task, ceiling)
      const incomplete = answer.length > MAX_DELEGATE_RESULT_CHARS
      return {
        forModel: `Câu trả lời của agent "${delegate.name}":\n${incomplete ? answer.slice(0, MAX_DELEGATE_RESULT_CHARS) : answer}`,
        forUser: `Đã giao việc cho ${delegate.name}`,
        ...(incomplete
          ? {
              incomplete: true,
              completenessNote: `Câu trả lời bị cắt ở ${String(MAX_DELEGATE_RESULT_CHARS)} ký tự.`,
            }
          : {}),
      }
    },
  }

  return {
    list: () => [tool as LocalToolDefinition],
    get: (name) => (name === DELEGATE_TOOL ? (tool as LocalToolDefinition) : undefined),
  }
}

/**
 * Khối nối vào hướng dẫn agent cha: model cần biết id và vai trò của từng agent liên kết. Đặt ở
 * system prompt thay vì trong mô tả tool để schema tool giữ nguyên (D2).
 */
export function describeDelegates(delegates: readonly Agent[]): string {
  if (delegates.length === 0) return ''
  const lines = delegates.map((agent) => {
    const role = firstLine(agent.instructions)
    return `- id: ${agent.id} · tên: ${agent.name}${role === '' ? '' : ` · vai trò: ${role}`}`
  })
  return [`Bạn có thể giao việc cho các agent sau bằng công cụ ${DELEGATE_TOOL}:`, ...lines].join(
    '\n',
  )
}

function refused(message: string): ToolResultSummary {
  return { forModel: message, forUser: 'Không giao được việc' }
}

/** Dòng đầu, tối đa 160 ký tự — đủ để model nhận ra vai trò, không đủ để tốn token. */
function firstLine(text: string): string {
  const line = text.split('\n')[0]?.trim() ?? ''
  return line.length <= 160 ? line : `${line.slice(0, 157)}...`
}
