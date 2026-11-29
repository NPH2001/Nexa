import { describe, expect, it, vi } from 'vitest'
import { openOneShotModel, stripJsonFence } from './one-shot-model.js'

function deps(provider: 'litellm' | 'openai') {
  const llm = { complete: vi.fn() }
  return {
    llm,
    deps: {
      resolveModel: () => ({ modelId: 'model-a', provider }),
      buildLlmClient: vi.fn(() => llm),
    },
  }
}

describe('openOneShotModel (phản biện trục 4, K1)', () => {
  it('internal_only + provider ngoài: ném TRƯỚC khi dựng client', () => {
    const { deps: d } = deps('openai')

    expect(() => openOneShotModel(d, 'internal_only', 1000)).toThrow(
      expect.objectContaining({ code: 'EXTERNAL_MODEL_NOT_ALLOWED_FOR_DOCUMENTS' }),
    )
    expect(d.buildLlmClient).not.toHaveBeenCalled()
  })

  it.each([
    ['internal_only', 'litellm'],
    ['public', 'litellm'],
    ['public', 'openai'],
  ] as const)('%s + %s: dựng client đúng provider và timeout', (scope, provider) => {
    const { deps: d, llm } = deps(provider)

    const opened = openOneShotModel(d, scope, 1234)

    expect(opened).toEqual({ modelId: 'model-a', llm })
    expect(d.buildLlmClient).toHaveBeenCalledWith(provider, 1234)
  })
})

describe('stripJsonFence', () => {
  it.each([
    ['```json\n{"a":1}\n```', '{"a":1}'],
    ['```\n{"a":1}```', '{"a":1}'],
    ['  {"a":1}  ', '{"a":1}'],
    ['trước ```json\n{}\n```', 'trước ```json\n{}\n```'],
  ])('%j → %j', (raw, expected) => {
    expect(stripJsonFence(raw)).toBe(expected)
  })
})
