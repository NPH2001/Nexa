import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { DEFAULT_ORG_POLICY, ERROR_CODES, orgPolicySchema } from '@nexa/shared-types'
import { AuditRepository, ConfigRepository } from '@nexa/local-store'
import { MemoryBackend, SecurityService } from '@nexa/security'
import { Logger, MemorySink, Redactor } from '@nexa/observability'
import { ConnectionService, ModelService, SettingsService, loadOrgPolicy } from './index.js'
import { makeTempStore, type TempStore } from '../../../tests/support/factories.js'

let ctx: TempStore | null = null
afterEach(() => {
  ctx?.cleanup()
  ctx = null
})

function makeServices(policyRaw: unknown = {}) {
  ctx = makeTempStore()
  const sink = new MemorySink()
  const redactor = new Redactor()
  const logger = new Logger({ sink, redactor, minLevel: 'debug' })

  const security = new SecurityService({ backend: new MemoryBackend(), logger, redactor })
  const repo = new ConfigRepository(ctx.store)
  const audit = new AuditRepository(ctx.store)
  const policy = orgPolicySchema.parse(policyRaw)

  const connections = new ConnectionService({
    repo,
    audit,
    security,
    profileId: ctx.profileId,
    policy,
    logger,
  })
  const models = new ModelService(repo, ctx.profileId, logger, policy)
  const settings = new SettingsService(repo, ctx.profileId, policy, logger)

  return {
    connections,
    models,
    settings,
    security,
    repo,
    audit,
    logger,
    sink,
    redactor,
    store: ctx,
  }
}

describe('ConnectionService — URL validation (§11.2)', () => {
  it('accepts a plain HTTPS URL and normalises the trailing slash', () => {
    const { connections } = makeServices()
    const saved = connections.save({
      type: 'jira',
      baseUrl: 'https://jira.internal/',
      username: 'nguyen.van.a',
      secret: 'PAT-0123456789',
      enabled: true,
    })
    expect(saved.baseUrl).toBe('https://jira.internal')
  })

  it.each([
    ['http://jira.internal', 'plain http'],
    ['ftp://jira.internal', 'non-web scheme'],
    ['https://user:pass@jira.internal', 'embedded credentials'],
    ['https://jira.internal?token=x', 'query string'],
    ['không phải url', 'garbage'],
  ])('rejects %s (%s)', (url) => {
    const { connections } = makeServices()
    expect(() =>
      connections.save({
        type: 'jira',
        baseUrl: url,
        username: 'a',
        secret: 'PAT-0123456789',
        enabled: true,
      }),
    ).toThrow(expect.objectContaining({ code: expect.stringMatching(/INVALID_URL/) }))
  })

  it('enforces the organisation domain allowlist', () => {
    const { connections } = makeServices({ allowedDomains: ['*.corp.local'] })

    expect(() =>
      connections.save({
        type: 'jira',
        baseUrl: 'https://jira.evil.example',
        username: 'a',
        secret: 'PAT-0123456789',
        enabled: true,
      }),
    ).toThrow(expect.objectContaining({ code: ERROR_CODES.DOMAIN_NOT_ALLOWED }))

    expect(
      connections.save({
        type: 'jira',
        baseUrl: 'https://jira.corp.local',
        username: 'a',
        secret: 'PAT-0123456789',
        enabled: true,
      }).baseUrl,
    ).toBe('https://jira.corp.local')
  })

  it('does not store anything when the URL is rejected', () => {
    const { connections, security } = makeServices()
    expect(() =>
      connections.save({
        type: 'jira',
        baseUrl: 'http://insecure.internal',
        username: 'a',
        secret: 'PAT-0123456789',
        enabled: true,
      }),
    ).toThrow()

    expect(connections.get('jira')).toBeNull()
    expect(security.hasCredential('jira')).toBe(false)
  })
})

describe('ConnectionService — credential lifecycle (§8.2)', () => {
  it('never writes the PAT into SQLite', () => {
    const { connections, store } = makeServices()
    const pat = 'PAT-super-bi-mat-0123456789'
    connections.save({
      type: 'jira',
      baseUrl: 'https://jira.internal',
      username: 'a',
      secret: pat,
      enabled: true,
    })
    store.store.close()

    expect(readFileSync(store.dbPath).toString('latin1')).not.toContain(pat)
  })

  it('keeps the existing credential when the secret field is left blank', () => {
    const { connections, security } = makeServices()
    connections.save({
      type: 'jira',
      baseUrl: 'https://jira.internal',
      username: 'a',
      secret: 'PAT-0123456789',
      enabled: true,
    })

    connections.save({
      type: 'jira',
      baseUrl: 'https://jira-new.internal',
      username: 'a',
      enabled: true,
    })

    expect(connections.get('jira')?.baseUrl).toBe('https://jira-new.internal')
    expect(security.readCredential('jira')).toBe('PAT-0123456789')
  })

  it('requires a credential the first time', () => {
    const { connections } = makeServices()
    expect(() =>
      connections.save({
        type: 'jira',
        baseUrl: 'https://jira.internal',
        username: 'a',
        enabled: true,
      }),
    ).toThrow(expect.objectContaining({ code: ERROR_CODES.VALIDATION_FAILED }))
  })

  it('requires a username for Atlassian but not for LiteLLM', () => {
    const { connections } = makeServices()
    expect(() =>
      connections.save({
        type: 'confluence',
        baseUrl: 'https://confluence.internal',
        username: '',
        secret: 'PAT-0123456789',
        enabled: true,
      }),
    ).toThrow(expect.objectContaining({ code: ERROR_CODES.VALIDATION_FAILED }))

    expect(
      connections.save({
        type: 'litellm',
        baseUrl: 'https://litellm.internal',
        username: null,
        secret: 'sk-0123456789abcdef',
        enabled: true,
      }).username,
    ).toBeNull()
  })

  it('does not require a username for mcpGateway — it authenticates with one bearer token (ADR-0005)', () => {
    const { connections } = makeServices()
    expect(
      connections.save({
        type: 'mcpGateway',
        baseUrl: 'https://gateway.internal/mcp/',
        username: null,
        secret: 'gw-secret-0123456789',
        enabled: true,
      }).username,
    ).toBeNull()
  })

  it('still enforces HTTPS + domain allowlist for the mcpGateway url', () => {
    const { connections } = makeServices({ allowedDomains: ['*.corp.local'] })
    expect(() =>
      connections.save({
        type: 'mcpGateway',
        baseUrl: 'http://gateway.internal/mcp/',
        username: null,
        secret: 'gw-secret-0123456789',
        enabled: true,
      }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_URL' }))

    expect(() =>
      connections.save({
        type: 'mcpGateway',
        baseUrl: 'https://gateway.evil.example/mcp/',
        username: null,
        secret: 'gw-secret-0123456789',
        enabled: true,
      }),
    ).toThrow(expect.objectContaining({ code: ERROR_CODES.DOMAIN_NOT_ALLOWED }))
  })

  it('deletes the credential together with the connection', () => {
    const { connections, security } = makeServices()
    connections.save({
      type: 'jira',
      baseUrl: 'https://jira.internal',
      username: 'a',
      secret: 'PAT-0123456789',
      enabled: true,
    })

    connections.delete('jira')

    expect(connections.get('jira')).toBeNull()
    expect(security.hasCredential('jira')).toBe(false)
  })

  it('registers a saved credential with the redactor immediately', () => {
    const { connections, redactor } = makeServices()
    const pat = 'PAT-can-duoc-che-0123456789'
    connections.save({
      type: 'jira',
      baseUrl: 'https://jira.internal',
      username: 'a',
      secret: pat,
      enabled: true,
    })

    expect(redactor.redactString(`token=${pat}`)).not.toContain(pat)
  })
})

describe('Org policy — direct OpenAI provider', () => {
  it('blocks saving a direct OpenAI connection without persisting metadata or secrets', () => {
    const { connections, security } = makeServices({ allowDirectOpenAi: false })

    expect(() =>
      connections.save({
        type: 'openai',
        baseUrl: 'https://api.openai.com',
        username: null,
        secret: 'sk-blocked-by-policy',
        enabled: true,
      }),
    ).toThrow(expect.objectContaining({ code: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY }))

    expect(connections.get('openai')).toBeNull()
    expect(security.hasCredential('openai')).toBe(false)
  })

  it('returns a policy error when testing OpenAI instead of attempting a connection', async () => {
    const { connections } = makeServices({ allowDirectOpenAi: false })

    await expect(connections.test('openai')).resolves.toMatchObject({
      ok: false,
      errorCode: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY,
    })
  })

  it('blocks an existing OpenAI connection at the execution boundary', () => {
    const allowed = makeServices()
    allowed.connections.save({
      type: 'openai',
      baseUrl: 'https://api.openai.com',
      username: null,
      secret: 'sk-existing-before-policy',
      enabled: true,
    })

    const blockedPolicy = orgPolicySchema.parse({ allowDirectOpenAi: false })
    const blockedConnections = new ConnectionService({
      repo: allowed.repo,
      audit: allowed.audit,
      security: allowed.security,
      profileId: allowed.store.profileId,
      policy: blockedPolicy,
      logger: allowed.logger,
    })

    expect(() => blockedConnections.buildLlmClient('openai', 10_000)).toThrow(
      expect.objectContaining({ code: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY }),
    )
  })

  it('blocks adding or resolving OpenAI models while keeping LiteLLM available', () => {
    const { models, repo, store } = makeServices({ allowDirectOpenAi: false })

    expect(() =>
      models.add({
        provider: 'openai',
        modelId: 'gpt-4o',
        displayName: 'GPT-4o',
        contextWindowTokens: 128_000,
      }),
    ).toThrow(expect.objectContaining({ code: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY }))

    const existing = repo.addModel(store.profileId, {
      provider: 'openai',
      modelId: 'gpt-existing',
      displayName: 'Existing external model',
      contextWindowTokens: 128_000,
    })
    expect(() => models.resolveForConversation(existing.modelId, existing.provider)).toThrow(
      expect.objectContaining({ code: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY }),
    )
    expect(() => models.setDefault(existing.id)).toThrow(
      expect.objectContaining({ code: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY }),
    )

    expect(
      models.add({
        provider: 'litellm',
        modelId: 'internal-model',
        displayName: 'Internal',
        contextWindowTokens: 128_000,
      }).provider,
    ).toBe('litellm')
  })
})

describe('ModelService', () => {
  it('does not clear the current default when asked to select an unknown model id', () => {
    const { models } = makeServices()
    const current = models.add({
      provider: 'litellm',
      modelId: 'model-a',
      displayName: 'A',
      contextWindowTokens: 128_000,
    })

    expect(() => models.setDefault('00000000-0000-4000-8000-000000000099')).toThrow(
      expect.objectContaining({ code: ERROR_CODES.MODEL_NOT_CONFIGURED }),
    )
    expect(models.getDefault()?.id).toBe(current.id)
  })

  it('resolves the default model when the conversation has none', () => {
    const { models } = makeServices()
    models.add({
      provider: 'litellm',
      modelId: 'model-a',
      displayName: 'A',
      contextWindowTokens: 128_000,
    })
    expect(models.resolveForConversation(null, null).modelId).toBe('model-a')
  })

  it('fails loudly when a conversation references a removed model', () => {
    const { models } = makeServices()
    const a = models.add({
      provider: 'litellm',
      modelId: 'model-a',
      displayName: 'A',
      contextWindowTokens: 128_000,
    })
    models.add({
      provider: 'litellm',
      modelId: 'model-b',
      displayName: 'B',
      contextWindowTokens: 128_000,
    })
    models.remove(a.id)

    // Không âm thầm chuyển sang model-b: người dùng phải biết model đã đổi.
    expect(() => models.resolveForConversation('model-a', 'litellm')).toThrow(
      expect.objectContaining({ code: ERROR_CODES.MODEL_NOT_CONFIGURED }),
    )
  })

  it('reports MODEL_NOT_CONFIGURED when nothing is configured at all', () => {
    const { models } = makeServices()
    expect(() => models.resolveForConversation(null, null)).toThrow(
      expect.objectContaining({ code: ERROR_CODES.MODEL_NOT_CONFIGURED }),
    )
  })

  it('marks models verified against GET /v1/models', async () => {
    const { models } = makeServices()
    models.add({
      provider: 'litellm',
      modelId: 'model-a',
      displayName: 'A',
      contextWindowTokens: 128_000,
    })
    models.add({
      provider: 'litellm',
      modelId: 'model-khong-ton-tai',
      displayName: 'B',
      contextWindowTokens: 128_000,
    })

    const result = await models.verifyAll('litellm', {
      listModels: () => Promise.resolve(['model-a', 'model-c']),
    } as never)

    expect(result.verified).toEqual(['model-a'])
    expect(result.unknown).toEqual(['model-khong-ton-tai'])
    expect(models.list().find((m) => m.modelId === 'model-a')?.verified).toBe(true)
  })

  it('leaves models unverified — not invalid — when the endpoint is unavailable', async () => {
    const { models } = makeServices()
    models.add({
      provider: 'litellm',
      modelId: 'model-a',
      displayName: 'A',
      contextWindowTokens: 128_000,
    })

    const result = await models.verifyAll('litellm', {
      listModels: () => Promise.reject(new Error('404')),
    } as never)

    expect(result.verified).toEqual([])
    expect(result.unknown).toEqual(['model-a'])
    expect(models.list()[0]?.verified).toBe(false)
  })
})

describe('SettingsService — policy precedence', () => {
  it('lets the organisation force a feature off regardless of user choice', () => {
    const { settings } = makeServices({ forcedFeatures: { jiraCreate: false } })
    const updated = settings.update({ features: { jiraCreate: true } as never })
    expect(updated.features.jiraCreate).toBe(false)
    expect(settings.lockedFeatureNames()).toContain('jiraCreate')
  })

  it('lets the organisation force tool scoping off — đường rollback của ADR 0009', () => {
    // Rollback cho cơ chế thu hẹp danh mục tool phải làm được bằng phân phối lại policy.json,
    // không cần build lại app. Cờ `toolScoping` đi qua đúng cơ chế forcedFeatures chung, nên
    // test này khẳng định nó không cần đường riêng nào.
    const { settings } = makeServices({ forcedFeatures: { toolScoping: false } })
    const updated = settings.update({ features: { toolScoping: true } as never })
    expect(updated.features.toolScoping).toBe(false)
    expect(settings.lockedFeatureNames()).toContain('toolScoping')
  })

  it('mặc định bật thu hẹp danh mục tool khi policy không nói gì', () => {
    const { settings } = makeServices({})
    expect(settings.get().features.toolScoping).toBe(true)
  })

  it('caps history retention at the organisation limit', () => {
    const { settings } = makeServices({ maxHistoryRetentionDays: 90 })
    expect(settings.update({ historyRetentionDays: 3650 }).historyRetentionDays).toBe(90)
    // 0 = giữ mãi, phải bị kéo xuống trần chứ không được coi là "nhỏ nhất".
    expect(settings.update({ historyRetentionDays: 0 }).historyRetentionDays).toBe(90)
  })

  it('keeps user retention when it is below the cap', () => {
    const { settings } = makeServices({ maxHistoryRetentionDays: 180 })
    expect(settings.update({ historyRetentionDays: 30 }).historyRetentionDays).toBe(30)
  })

  it('persists settings across service instances', () => {
    const { settings, repo, store } = makeServices()
    settings.update({ maxFileSizeMb: 10 })

    const { logger } = { logger: new Logger({ sink: new MemorySink() }) }
    const reloaded = new SettingsService(repo, store.profileId, DEFAULT_ORG_POLICY, logger)
    expect(reloaded.get().maxFileSizeMb).toBe(10)
  })
})

describe('loadOrgPolicy', () => {
  it('keeps the app available but disables direct OpenAI when a present policy is invalid', () => {
    const logger = new Logger({ sink: new MemorySink() })
    expect(loadOrgPolicy({ allowedDomains: 'không phải mảng' }, logger)).toEqual({
      ...DEFAULT_ORG_POLICY,
      allowDirectOpenAi: false,
    })
    expect(loadOrgPolicy(null, logger)).toEqual(DEFAULT_ORG_POLICY)
  })

  it('reads a valid policy', () => {
    const logger = new Logger({ sink: new MemorySink() })
    const policy = loadOrgPolicy(
      { allowedDomains: ['*.corp.local'], allowDirectOpenAi: false },
      logger,
    )
    expect(policy.allowedDomains).toEqual(['*.corp.local'])
    expect(policy.allowDirectOpenAi).toBe(false)
  })
})

describe('ConnectionService — Redmine và XWiki (ADR 0010)', () => {
  function withTester(tested: string[]) {
    const base = makeServices()
    const connections = new ConnectionService({
      repo: base.repo,
      audit: base.audit,
      security: base.security,
      profileId: base.store.profileId,
      policy: DEFAULT_ORG_POLICY,
      logger: base.logger,
      testAtlassian: (type) => {
        tested.push(type)
        return Promise.resolve({
          ok: true,
          checkedAt: new Date().toISOString(),
          detail: `ok ${type}`,
        })
      },
    })
    return { ...base, connections }
  }

  it('lưu được không cần username, và secret đi vào secure storage', () => {
    const { connections, security } = withTester([])
    for (const type of ['redmine', 'xwiki'] as const) {
      const saved = connections.save({
        type,
        baseUrl:
          type === 'redmine'
            ? 'https://redmine.internal'
            : 'https://wiki.internal/rest/wikis/xwiki/aiLLM/mcp',
        username: 'bi-bo-qua',
        secret: `${type}-fake-secret-0123456789`,
        enabled: true,
      })
      expect(saved.username).toBeNull()
      expect(saved.hasCredential).toBe(true)
      expect(security.readCredential(type)).toBe(`${type}-fake-secret-0123456789`)
    }
  })

  it('chưa cấu hình ⇒ mã lỗi riêng của từng hệ thống, không gọi tester', async () => {
    const tested: string[] = []
    const { connections } = withTester(tested)
    expect((await connections.test('redmine')).errorCode).toBe(ERROR_CODES.REDMINE_CONFIG_REQUIRED)
    expect((await connections.test('xwiki')).errorCode).toBe(ERROR_CODES.XWIKI_CONFIG_REQUIRED)
    expect(tested).toEqual([])
  })

  it('đã cấu hình ⇒ chuyển đúng loại kết nối cho tester MCP', async () => {
    const tested: string[] = []
    const { connections } = withTester(tested)
    connections.save({
      type: 'xwiki',
      baseUrl: 'https://wiki.internal/rest/wikis/xwiki/aiLLM/mcp',
      username: null,
      secret: 'xwiki-fake-secret-0123456789',
      enabled: true,
    })
    const result = await connections.test('xwiki')
    expect(result).toMatchObject({ ok: true, detail: 'ok xwiki' })
    expect(tested).toEqual(['xwiki'])
  })

  it('URL XWiki vẫn phải là HTTPS', () => {
    const { connections } = withTester([])
    expect(() =>
      connections.save({
        type: 'xwiki',
        baseUrl: 'http://wiki.internal/rest/wikis/xwiki/aiLLM/mcp',
        username: null,
        secret: 'xwiki-fake-secret-0123456789',
        enabled: true,
      }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_URL' }))
  })

  it('ServiceDesk Plus: giữ tên tài khoản, bắt HTTPS, chưa cấu hình ⇒ SDP_CONFIG_REQUIRED', async () => {
    const tested: string[] = []
    const { connections } = withTester(tested)
    expect((await connections.test('sdp')).errorCode).toBe(ERROR_CODES.SDP_CONFIG_REQUIRED)
    expect(() =>
      connections.save({
        type: 'sdp',
        baseUrl: 'http://sdp.internal',
        username: 'tech.one',
        secret: 'sdp-fake-pat-0123456789',
        enabled: true,
      }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_URL' }))
    const saved = connections.save({
      type: 'sdp',
      baseUrl: 'https://sdp.internal',
      username: 'tech.one',
      secret: 'sdp-fake-pat-0123456789',
      enabled: true,
    })
    expect(saved.username).toBe('tech.one')
    expect(await connections.test('sdp')).toMatchObject({ ok: true, detail: 'ok sdp' })
    expect(tested).toEqual(['sdp'])
  })
})
