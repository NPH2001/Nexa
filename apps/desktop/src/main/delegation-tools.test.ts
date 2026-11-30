import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@nexa/shared-types'
import {
  DELEGATE_TOOL,
  MAX_DELEGATE_RESULT_CHARS,
  createDelegationToolRegistry,
  describeDelegates,
} from './delegation-tools.js'

function agent(over: Partial<Agent> = {}): Agent {
  return {
    id: '00000000-0000-4000-8000-0000000000b1',
    profileId: 'p',
    name: 'Tra cứu Jira',
    icon: '🔍',
    instructions: 'Chuyên tra cứu issue Jira.\nTrả lời ngắn.',
    toolCeiling: 'jira-full',
    localGroups: { commitments: false, baWorkbench: false },
    modelId: null,
    modelProvider: null,
    delegateIds: [],
    archived: false,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...over,
  }
}

function tool(deps: Parameters<typeof createDelegationToolRegistry>[0]) {
  const registry = createDelegationToolRegistry(deps)
  const definition = registry?.get(DELEGATE_TOOL)
  if (definition === undefined) throw new Error('tool missing')
  return (input: { agent_id: string; task: string }) =>
    definition.execute(definition.inputSchema.parse(input))
}

describe('createDelegationToolRegistry', () => {
  it('không có agent liên kết ⇒ không có registry', () => {
    expect(
      createDelegationToolRegistry({ parentCeiling: 'all', delegates: [], run: vi.fn() }),
    ).toBeNull()
  })

  it('tool là READ, schema không phụ thuộc agent liên kết', () => {
    const a = createDelegationToolRegistry({
      parentCeiling: 'all',
      delegates: [agent()],
      run: vi.fn(),
    })?.list()[0]
    const b = createDelegationToolRegistry({
      parentCeiling: 'jira-read',
      delegates: [agent({ id: 'x', name: 'Khác' })],
      run: vi.fn(),
    })?.list()[0]
    expect(a?.riskLevel).toBe('READ')
    expect(JSON.stringify([a?.name, a?.description, a?.jsonSchema])).toBe(
      JSON.stringify([b?.name, b?.description, b?.jsonSchema]),
    )
  })

  it('chạy agent con với trần chỉ đọc là phần giao, và trả câu trả lời cho model', async () => {
    const delegate = agent()
    const run = vi.fn(async () => 'Có 3 issue quá hạn')
    const result = await tool({ parentCeiling: 'all', delegates: [delegate], run })({
      agent_id: delegate.id,
      task: 'Đếm issue quá hạn',
    })
    expect(run).toHaveBeenCalledWith(delegate, 'Đếm issue quá hạn', 'jira-read')
    expect(result.forModel).toContain('Có 3 issue quá hạn')
    expect(result.incomplete).toBeUndefined()
  })

  it('id không thuộc danh sách liên kết ⇒ từ chối, không chạy', async () => {
    const run = vi.fn()
    const result = await tool({ parentCeiling: 'all', delegates: [agent()], run })({
      agent_id: '00000000-0000-4000-8000-0000000000ff',
      task: 'x',
    })
    expect(run).not.toHaveBeenCalled()
    expect(result.forModel).toContain('Không có agent liên kết')
  })

  it('hai trần khác hệ ⇒ từ chối, không chạy', async () => {
    const delegate = agent({ toolCeiling: 'redmine-read' })
    const run = vi.fn()
    const result = await tool({ parentCeiling: 'jira-read', delegates: [delegate], run })({
      agent_id: delegate.id,
      task: 'x',
    })
    expect(run).not.toHaveBeenCalled()
    expect(result.forModel).toContain('không có phần chung')
  })

  it('tối đa 3 lần mỗi lượt', async () => {
    const delegate = agent()
    const run = vi.fn(async () => 'ok')
    const call = tool({ parentCeiling: 'all', delegates: [delegate], run })
    for (let i = 0; i < 3; i++) await call({ agent_id: delegate.id, task: 'x' })
    const fourth = await call({ agent_id: delegate.id, task: 'x' })
    expect(run).toHaveBeenCalledTimes(3)
    expect(fourth.forModel).toContain('Đã giao việc 3 lần')
  })

  it('câu trả lời dài bị cắt và đánh dấu chưa đầy đủ', async () => {
    const delegate = agent()
    const run = vi.fn(async () => 'a'.repeat(MAX_DELEGATE_RESULT_CHARS + 50))
    const result = await tool({ parentCeiling: 'all', delegates: [delegate], run })({
      agent_id: delegate.id,
      task: 'x',
    })
    expect(result.incomplete).toBe(true)
    expect(result.forModel.length).toBeLessThan(MAX_DELEGATE_RESULT_CHARS + 100)
  })
})

describe('describeDelegates', () => {
  it('liệt kê id, tên và dòng đầu hướng dẫn', () => {
    const text = describeDelegates([agent()])
    expect(text).toContain(DELEGATE_TOOL)
    expect(text).toContain('00000000-0000-4000-8000-0000000000b1')
    expect(text).toContain('Tra cứu Jira')
    expect(text).toContain('Chuyên tra cứu issue Jira.')
    expect(text).not.toContain('Trả lời ngắn.')
  })

  it('không có agent ⇒ chuỗi rỗng', () => {
    expect(describeDelegates([])).toBe('')
  })
})
