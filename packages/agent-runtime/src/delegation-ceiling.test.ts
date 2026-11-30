import { describe, expect, it } from 'vitest'
import { TOOL_PRESET_FLAGS, TOOL_PRESETS } from '@nexa/shared-types'
import { delegationCeiling } from './tool-preset-selector.js'

describe('delegationCeiling (openspec add-agent-delegation, D3)', () => {
  it('cha rộng, con hẹp ⇒ bản chỉ đọc của con', () => {
    expect(delegationCeiling('all', 'jira-full')).toBe('jira-read')
  })

  it('con rộng hơn cha ⇒ cha', () => {
    expect(delegationCeiling('redmine-read', 'all')).toBe('redmine-read')
  })

  it('cả hai là all ⇒ all-read', () => {
    expect(delegationCeiling('all', 'all')).toBe('all-read')
  })

  it('hai hệ khác nhau ⇒ null', () => {
    expect(delegationCeiling('jira-read', 'redmine-read')).toBeNull()
    expect(delegationCeiling('jira-full', 'xwiki-full')).toBeNull()
  })

  it('với mọi cặp preset: kết quả là preset có sẵn, chỉ đọc, và nằm trong cả hai trần', () => {
    for (const parent of TOOL_PRESETS) {
      for (const delegate of TOOL_PRESETS) {
        const result = delegationCeiling(parent, delegate)
        if (result === null) continue
        expect(TOOL_PRESETS).toContain(result)
        const flags = TOOL_PRESET_FLAGS[result]
        expect(flags.every((f) => TOOL_PRESET_FLAGS['all-read'].includes(f))).toBe(true)
        expect(flags.every((f) => TOOL_PRESET_FLAGS[parent].includes(f))).toBe(true)
        expect(flags.every((f) => TOOL_PRESET_FLAGS[delegate].includes(f))).toBe(true)
      }
    }
  })
})
