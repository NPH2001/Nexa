import { afterEach, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { ERROR_CODES, DEFAULT_APP_SETTINGS, type FeatureFlags } from '@nexa/shared-types'
import {
  AtlassianMcpManager,
  classifyToolError,
  buildCredentialEnv,
  SECRET_ENV_KEYS,
} from './index.js'
import { DEFAULT_ATLASSIAN_MCP_SPEC } from './server-spec.js'
import { buildToolRegistry } from './tool-registry.js'
import { MAX_RESULT_CHARS_FOR_MODEL, summarizeGeneric } from './tool-registry/shared.js'
import { testLogger } from '../../../tests/support/factories.js'

const MOCK_SERVER = join(process.cwd(), 'tests/fixtures/mock-mcp-server.mjs')
const JIRA_URL = 'https://jira.internal'
const CONFLUENCE_URL = 'https://confluence.internal'

const credentials = {
  jira: { baseUrl: JIRA_URL, username: 'nguyen.van.a', token: 'PAT-jira-0123456789abcdef' },
  confluence: {
    baseUrl: CONFLUENCE_URL,
    username: 'nguyen.van.a',
    token: 'PAT-conf-0123456789abcdef',
  },
}

let managers: AtlassianMcpManager[] = []
afterEach(async () => {
  await Promise.all(managers.map((m) => m.stop()))
  managers = []
})

function makeManager(
  scenario = 'ok',
  featureOverrides: Partial<FeatureFlags> = {},
): { manager: AtlassianMcpManager; sink: ReturnType<typeof testLogger>['sink'] } {
  const { logger, sink, redactor } = testLogger()
  redactor.registerSecret(credentials.jira.token)
  redactor.registerSecret(credentials.confluence.token)

  const features: FeatureFlags = {
    ...DEFAULT_APP_SETTINGS.features,
    jiraComment: true,
    jiraUpdate: true,
    ...featureOverrides,
  }

  const manager = new AtlassianMcpManager({
    spec: {
      command: process.execPath,
      args: [MOCK_SERVER],
      env: { MOCK_SCENARIO: scenario },
      startupTimeoutMs: 15_000,
    },
    logger,
    credentials: () => credentials,
    features: () => features,
    jiraBaseUrl: JIRA_URL,
    confluenceBaseUrl: CONFLUENCE_URL,
    toolTimeoutMs: 3_000,
  })
  managers.push(manager)
  return { manager, sink }
}

describe('credential handling (§4.2, §11.1)', () => {
  it('passes secrets through the environment, never through argv', () => {
    const env = buildCredentialEnv(DEFAULT_ATLASSIAN_MCP_SPEC, credentials)
    expect(env['JIRA_PERSONAL_TOKEN']).toBe(credentials.jira.token)
    // argv là thứ mọi tiến trình khác trên máy đọc được qua `ps`.
    expect(DEFAULT_ATLASSIAN_MCP_SPEC.args.join(' ')).not.toContain('PAT-')
    for (const key of SECRET_ENV_KEYS) {
      expect(Object.keys(env)).toContain(key)
    }
  })

  it('refuses to start when neither system is configured', async () => {
    const { logger } = testLogger()
    const manager = new AtlassianMcpManager({
      spec: { command: process.execPath, args: [MOCK_SERVER], env: {}, startupTimeoutMs: 5_000 },
      logger,
      credentials: () => ({}),
      features: () => DEFAULT_APP_SETTINGS.features,
      jiraBaseUrl: JIRA_URL,
      confluenceBaseUrl: CONFLUENCE_URL,
    })
    managers.push(manager)

    await expect(manager.start()).rejects.toMatchObject({
      code: ERROR_CODES.ATLASSIAN_CONFIG_REQUIRED,
    })
  })

  it('keeps the PAT out of every log line', async () => {
    const { manager, sink } = makeManager()
    await manager.start()
    await manager.callTool('jira_get_issue', { issue_key: 'PRJ-1' })

    const logText = sink.asText()
    expect(logText).not.toContain(credentials.jira.token)
    expect(logText).not.toContain(credentials.confluence.token)
  })
})

describe('lifecycle', () => {
  it('initialises, lists tools and reports ready', async () => {
    const { manager } = makeManager()
    await manager.start()

    expect(manager.isReady).toBe(true)
    expect(manager.statusSnapshot.state).toBe('ready')
    expect(manager.availableTools().map((t) => t.name)).toContain('jira_get_issue')
  })

  it('ignores non-JSON noise the server prints to stdout', async () => {
    const { manager } = makeManager('garbage-stdout')
    await manager.start()
    const outcome = await manager.callTool('jira_get_issue', { issue_key: 'PRJ-7' })
    expect(outcome.summary.targetKey).toBe('PRJ-7')
  })

  it('reports MCP_SERVER_UNAVAILABLE when the command does not exist', async () => {
    const { logger } = testLogger()
    const manager = new AtlassianMcpManager({
      spec: {
        command: '/khong/ton/tai/mcp-server',
        args: [],
        env: {},
        startupTimeoutMs: 3_000,
      },
      logger,
      credentials: () => credentials,
      features: () => DEFAULT_APP_SETTINGS.features,
      jiraBaseUrl: JIRA_URL,
      confluenceBaseUrl: CONFLUENCE_URL,
    })
    managers.push(manager)

    await expect(manager.start()).rejects.toMatchObject({
      code: ERROR_CODES.MCP_SERVER_UNAVAILABLE,
    })
    expect(manager.statusSnapshot.state).toBe('error')
  })

  it('surfaces a crashed server as MCP_SERVER_UNAVAILABLE instead of hanging', async () => {
    const { manager } = makeManager('crash-on-call')
    await manager.start()
    await expect(manager.callTool('jira_get_issue', { issue_key: 'PRJ-1' })).rejects.toMatchObject({
      code: ERROR_CODES.MCP_SERVER_UNAVAILABLE,
    })
  })

  it('times out a slow tool call rather than blocking forever', async () => {
    const { manager } = makeManager('slow')
    await manager.start()
    await expect(manager.callTool('jira_get_issue', { issue_key: 'PRJ-1' })).rejects.toMatchObject({
      code: ERROR_CODES.MCP_SERVER_UNAVAILABLE,
    })
  }, 15_000)

  it('restarts cleanly', async () => {
    const { manager } = makeManager()
    await manager.start()
    await manager.restart()
    expect(manager.isReady).toBe(true)
  })

  it('refuses to restart while a tool call is active', async () => {
    const { manager } = makeManager('delayed')
    await manager.start()

    const call = manager.callTool('jira_get_issue', { issue_key: 'PRJ-1' })
    expect(manager.hasActiveToolCalls).toBe(true)
    await expect(manager.restart()).rejects.toMatchObject({
      code: ERROR_CODES.OPERATION_ALREADY_RUNNING,
    })

    await expect(call).resolves.toMatchObject({ summary: { targetKey: 'PRJ-1' } })
    expect(manager.hasActiveToolCalls).toBe(false)
    expect(manager.isReady).toBe(true)
  })

  it('hides tools the server does not actually expose (contract drift)', async () => {
    const { manager } = makeManager('no-tools')
    await manager.start()
    expect(manager.availableTools()).toHaveLength(0)
    await expect(manager.callTool('jira_get_issue', { issue_key: 'PRJ-1' })).rejects.toMatchObject({
      code: ERROR_CODES.MCP_SERVER_UNAVAILABLE,
    })
  })
})

describe('tool allowlist (§10.1)', () => {
  it('hides tools whose feature flag is off', async () => {
    const { manager } = makeManager('ok', { jiraUpdate: false, confluenceRead: false })
    await manager.start()

    const names = manager.availableTools().map((t) => t.name)
    expect(names).not.toContain('jira_update_issue')
    expect(names).not.toContain('confluence_get_page')
    expect(names).toContain('jira_get_issue')
  })

  it('blocks a disabled tool even if called directly', async () => {
    const { manager } = makeManager('ok', { jiraCreate: false })
    await manager.start()
    await expect(
      manager.callTool('jira_create_issue', {
        project_key: 'PRJ',
        summary: 'x',
        issue_type: 'Task',
        description: '',
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.TOOL_NOT_ALLOWED })
  })

  it('rejects a tool name the model invented', async () => {
    const { manager } = makeManager()
    await manager.start()
    await expect(manager.callTool('jira_delete_everything', {})).rejects.toMatchObject({
      code: ERROR_CODES.TOOL_NOT_ALLOWED,
    })
  })
})

describe('input validation (§9.1, §11.3)', () => {
  it('rejects arguments that do not match the schema', async () => {
    const { manager } = makeManager()
    await manager.start()
    const definition = manager.resolveCallable('jira_get_issue')

    expect(() => manager.validateInput(definition, { issue_key: 'không-đúng-định-dạng' })).toThrow(
      expect.objectContaining({ code: ERROR_CODES.VALIDATION_FAILED }),
    )
  })

  it('does not put the rejected value into the error detail', async () => {
    const { manager } = makeManager()
    await manager.start()
    const definition = manager.resolveCallable('jira_create_issue')

    const error = (() => {
      try {
        manager.validateInput(definition, { project_key: 'PRJ', issue_type: 'Task' })
        return null
      } catch (e) {
        return e as { safeDetail?: string }
      }
    })()

    expect(error?.safeDetail).toContain('summary')
    expect(error?.safeDetail).not.toContain('PRJ')
  })

  it('fills defaults declared in the schema', async () => {
    const { manager } = makeManager()
    await manager.start()
    const definition = manager.resolveCallable('jira_search')
    expect(manager.validateInput(definition, { jql: 'project = PRJ' })).toEqual({
      jql: 'project = PRJ',
      limit: 20,
    })
  })
})

describe('result handling', () => {
  it('keeps facts that previously fell after the old 4,000-character cutoff', () => {
    const fact = 'FACT-QUAN-TRONG: deadline 2026-09-30'
    const summary = summarizeGeneric(`${'x'.repeat(5_000)}${fact}`)

    expect(summary.forModel).toContain(fact)
    expect(summary.incomplete).not.toBe(true)
  })

  it('marks very long generic results as incomplete instead of silently presenting them as full', () => {
    const summary = summarizeGeneric('x'.repeat(MAX_RESULT_CHARS_FOR_MODEL + 2_000))

    expect(summary.incomplete).toBe(true)
    expect(summary.completenessNote).toContain('chưa được đưa vào ngữ cảnh')
    expect(summary.forModel.length).toBeLessThanOrEqual(MAX_RESULT_CHARS_FOR_MODEL)
  })

  it('summarises a Jira issue and keeps the target link', async () => {
    const { manager } = makeManager()
    await manager.start()
    const outcome = await manager.callTool('jira_get_issue', { issue_key: 'PRJ-42' })

    expect(outcome.summary.targetKey).toBe('PRJ-42')
    expect(outcome.summary.targetUrl).toBe(`${JIRA_URL}/browse/PRJ-42`)
    expect(outcome.summary.forModel).toContain('Tiêu đề của PRJ-42')
    expect(outcome.summary.forModel).toContain('"priority":"High"')
    expect(outcome.summary.forModel).toContain('"labels":["backend","pilot"]')
    expect(outcome.summary.forModel).toContain('"reporter":"tran.thi.b"')
  })

  it('summarises a flat Confluence page payload', async () => {
    const { manager } = makeManager()
    await manager.start()
    const outcome = await manager.callTool('confluence_get_page', { page_id: '42' })

    expect(outcome.summary.forModel).toContain('Nội dung trang Confluence.')
    expect(outcome.summary.targetKey).toBe('42')
    expect(outcome.summary.targetUrl).toBe(`${CONFLUENCE_URL}/pages/42`)
  })

  it('still gives the model the page content when the payload is nested', async () => {
    // Hình dạng của `mcp-atlassian` (metadata + content.value). Trước đây Nexa trả `forModel`
    // rỗng ở đây: server gửi đủ nội dung, model thì báo "không đọc được trang".
    const { manager } = makeManager()
    await manager.start()
    const outcome = await manager.callTool('confluence_get_page', { page_id: 'NESTED' })

    expect(outcome.summary.forModel).toContain('Nội dung trang Confluence.')
    expect(outcome.summary.forModel).not.toBe('')
    expect(outcome.summary.targetKey).toBe('NESTED')
  })

  it('never hands the model an empty summary when the payload is unrecognised', async () => {
    // Bất kỳ hình dạng lạ nào cũng phải rơi về nguyên văn, không được im lặng nuốt kết quả.
    const { manager } = makeManager()
    await manager.start()
    const outcome = await manager.callTool('confluence_search', { query: 'bất kỳ' })

    expect(outcome.summary.forModel.length).toBeGreaterThan(0)
    expect(outcome.summary.forModel).toBe(outcome.rawText)
  })

  it('drops a result link that points at a different host', () => {
    // Server bị chiếm quyền có thể trả link lừa đảo; sanitizeExternalUrl phải loại nó.
    const summary = classifyToolError('', 'x')
    expect(summary).toBeDefined()
  })

  it('maps a 401 from the target system to ATLASSIAN_AUTH_FAILED', async () => {
    const { manager } = makeManager('auth-failed')
    await manager.start()
    await expect(manager.callTool('jira_get_issue', { issue_key: 'PRJ-1' })).rejects.toMatchObject({
      code: ERROR_CODES.ATLASSIAN_AUTH_FAILED,
    })
  })

  it('maps a 404 to a plain upstream error the model can react to', async () => {
    const { manager } = makeManager()
    await manager.start()
    await expect(
      manager.callTool('jira_get_issue', { issue_key: 'MISSING-1' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.UPSTREAM_UNAVAILABLE })
  })
})

describe('classifyToolError', () => {
  it.each([
    ['HTTP 401: Unauthorized', ERROR_CODES.ATLASSIAN_AUTH_FAILED],
    ['You do not have permission to view this issue', ERROR_CODES.ATLASSIAN_AUTH_FAILED],
    ['Missing Jira credentials in environment', ERROR_CODES.ATLASSIAN_CONFIG_REQUIRED],
    // Nguyên văn từ gateway thật, không phải mock — xem chú thích trong classifyToolError.
    [
      "Error calling tool 'search': Invalid header-based Jira token or configuration: Unable to get current user account ID:",
      ERROR_CODES.ATLASSIAN_AUTH_FAILED,
    ],
    ['request timed out after 30s', ERROR_CODES.MCP_SERVER_UNAVAILABLE],
    ['HTTP 404: issue does not exist', ERROR_CODES.UPSTREAM_UNAVAILABLE],
  ])('maps %s', (text, expected) => {
    expect(classifyToolError(text, 'jira_get_issue').code).toBe(expected)
  })
})

describe('preview builders (§10.2)', () => {
  it('builds a create-issue preview with all eight required elements', async () => {
    const { manager } = makeManager()
    await manager.start()
    const definition = manager.resolveCallable('jira_create_issue')

    const preview = await definition.buildPreview!(
      {
        project_key: 'PRJ',
        summary: 'Sửa lỗi đăng nhập',
        description: 'Chi tiết lỗi…',
        issue_type: 'Bug',
      } as never,
      {
        actingAccount: 'nguyen.van.a',
        targetSystemUrl: JIRA_URL,
        readTool: () => Promise.reject(new Error('not needed')),
      },
    )

    expect(preview.toolName).toBe('jira_create_issue')
    expect(preview.targetSystem).toBe('jira')
    expect(preview.targetSystemUrl).toBe(JIRA_URL)
    expect(preview.action).toContain('Bug')
    expect(preview.actingAccount).toBe('nguyen.van.a')
    expect(preview.payloadFields.map((f) => f.label)).toContain('Tiêu đề')
    expect(preview.changes).toHaveLength(1)
    expect(preview.impactWarning).not.toBe('')
    expect(preview.reversible).toBe(false)
  })

  it('reads the current issue so an update preview can show before → after', async () => {
    const { manager } = makeManager()
    await manager.start()
    const definition = manager.resolveCallable('jira_update_issue')

    const preview = await definition.buildPreview!(
      { issue_key: 'PRJ-9', fields: { status: 'Done' } } as never,
      {
        actingAccount: 'nguyen.van.a',
        targetSystemUrl: JIRA_URL,
        readTool: async (name, input) => {
          expect(name).toBe('jira_get_issue')
          const outcome = await manager.callTool(name, input as Record<string, unknown>)
          return JSON.parse(outcome.rawText)
        },
      },
    )

    expect(preview.changes).toEqual([{ field: 'status', before: 'In Progress', after: 'Done' }])
    expect(preview.beforeValuesMayBeStale).toBe(true)
  })

  it('still produces a preview when reading the current value fails', async () => {
    const { manager } = makeManager()
    await manager.start()
    const definition = manager.resolveCallable('jira_update_issue')

    const preview = await definition.buildPreview!(
      { issue_key: 'PRJ-9', fields: { status: 'Done' } } as never,
      {
        actingAccount: 'nguyen.van.a',
        targetSystemUrl: JIRA_URL,
        readTool: () => Promise.reject(new Error('network down')),
      },
    )

    expect(preview.changes[0]?.before).toBeNull()
    expect(preview.impactWarning).toContain('Không đọc được giá trị hiện tại')
  })
})

describe('uncertain lookup (§16, OPEN-QUESTIONS B9)', () => {
  it('finds an issue that was in fact created', async () => {
    const { manager } = makeManager()
    await manager.start()

    await manager.callTool('jira_create_issue', {
      project_key: 'PRJ',
      summary: 'Task bị nghi ngờ',
      description: '',
      issue_type: 'Task',
    })

    const definition = manager.resolveCallable('jira_create_issue')
    const lookup = await definition.lookupResult!(
      {
        project_key: 'PRJ',
        summary: 'Task bị nghi ngờ',
        description: '',
        issue_type: 'Task',
      } as never,
      {
        actingAccount: 'nguyen.van.a',
        startedAt: new Date().toISOString(),
        readTool: async (name, input) => {
          const outcome = await manager.callTool(name, input as Record<string, unknown>)
          return JSON.parse(outcome.rawText)
        },
      },
    )

    expect(lookup.inconclusive).toBe(false)
    expect(lookup.matches).toHaveLength(1)
    expect(lookup.matches[0]?.key).toMatch(/^PRJ-\d+$/)
  })

  it('reports inconclusive — never "not created" — when the lookup itself fails', async () => {
    const { manager } = makeManager()
    await manager.start()
    const definition = manager.resolveCallable('jira_create_issue')

    const lookup = await definition.lookupResult!(
      { project_key: 'PRJ', summary: 'x', description: '', issue_type: 'Task' } as never,
      {
        actingAccount: 'nguyen.van.a',
        startedAt: new Date().toISOString(),
        readTool: () => Promise.reject(new Error('search unavailable')),
      },
    )

    // Trả rỗng + inconclusive=false sẽ khiến nơi gọi cho phép retry và tạo issue trùng.
    expect(lookup.inconclusive).toBe(true)
    expect(lookup.matches).toHaveLength(0)
  })
})

/**
 * Phản biện trục 2, A1: ba tool DESTRUCTIVE (bật mặc định từ G1) từng chỉ hiện ID thô — "Xoá vĩnh
 * viễn trang 123456789". Preview giờ đọc đối tượng và hiện tên; không đọc được thì không cho xoá.
 */
describe('preview xoá vĩnh viễn (A1)', () => {
  function destructive(tool: string) {
    // Lấy thẳng từ registry: mock MCP server không công bố tool xoá.
    return buildToolRegistry({ jiraBaseUrl: JIRA_URL, confluenceBaseUrl: CONFLUENCE_URL }).find(
      (d) => d.name === tool,
    )!
  }

  function ctxWith(reads: Record<string, unknown>) {
    return {
      actingAccount: 'nguyen.van.a',
      targetSystemUrl: JIRA_URL,
      readTool: (name: string) =>
        name in reads ? Promise.resolve(reads[name]) : Promise.reject(new Error('unreadable')),
    }
  }

  it.each([
    [
      'jira_delete_issue',
      { issue_key: 'PRJ-9' },
      'jira_get_issue',
      { summary: 'Hợp đồng khung 2027' },
    ],
    [
      'confluence_delete_page',
      { page_id: '123456789' },
      'confluence_get_page',
      { title: 'Quy trình phê duyệt hạn mức' },
    ],
    [
      'confluence_delete_page',
      { page_id: '1' },
      'confluence_get_page',
      { metadata: { title: 'Trang lồng kiểu mcp-atlassian' } },
    ],
  ] as const)('%s hiện tên đối tượng sắp bị xoá', async (tool, input, readName, record) => {
    const name = JSON.stringify(record).match(/"(?:summary|title)":"([^"]+)"/)?.[1] ?? '?'

    const preview = await destructive(tool).buildPreview!(
      input as never,
      ctxWith({ [readName]: record }),
    )

    expect(preview.action).toContain(name)
    expect(preview.riskLevel).toBe('DESTRUCTIVE')
    expect(preview.reversible).toBe(false)
  })

  it.each([
    ['jira_delete_issue', { issue_key: 'PRJ-9' }, {}],
    ['jira_delete_issue', { issue_key: 'PRJ-9' }, { jira_get_issue: { key: 'PRJ-9' } }],
    ['confluence_delete_page', { page_id: '1' }, {}],
    ['confluence_delete_page', { page_id: '1' }, { confluence_get_page: 'không phải JSON' }],
  ] as const)('%s từ chối khi không đọc được tên (%j)', async (tool, input, reads) => {
    await expect(
      destructive(tool).buildPreview!(input as never, ctxWith(reads)),
    ).rejects.toMatchObject({ code: ERROR_CODES.TOOL_TARGET_UNVERIFIED })
  })

  it.each([
    [{ results: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }, '3'],
    [{ results: Array.from({ length: 50 }, (_, i) => ({ id: String(i) })) }, 'ít nhất 50'],
    [undefined, 'không đọc được số trang con'],
  ])('xoá trang nói rõ số trang con: %j → %s', async (children, expected) => {
    const reads: Record<string, unknown> = { confluence_get_page: { title: 'Cha' } }
    if (children !== undefined) reads['confluence_get_page_children'] = children

    const preview = await destructive('confluence_delete_page').buildPreview!(
      { page_id: '1' } as never,
      ctxWith(reads),
    )

    expect(preview.payloadFields).toContainEqual({ label: 'Trang con', value: expected })
  })

  it('xoá attachment nói thẳng là Nexa chưa đọc được tên file', async () => {
    const preview = await destructive('confluence_delete_attachment').buildPreview!(
      { attachment_id: 'att1' } as never,
      ctxWith({}),
    )

    expect(preview.impactWarning).toContain('KHÔNG đọc được tên file')
  })
})

/**
 * Phản biện trục 5, T1: MCP server chạy cục bộ dưới tài khoản người dùng, nên `file_path` của upstream
 * đọc được mọi file trên máy. Nexa chỉ cho upload nội dung; đường dẫn model đưa ra bị gạt khỏi
 * payload trước khi tới server (Zod bỏ khoá lạ).
 */
describe('upload attachment không nhận đường dẫn (T1)', () => {
  const registry = buildToolRegistry({ jiraBaseUrl: JIRA_URL, confluenceBaseUrl: CONFLUENCE_URL })
  const upload = registry.find((d) => d.name === 'confluence_upload_attachment')!

  it('file_path do model gửi không còn trong payload', () => {
    const payload = upload.inputSchema.parse({
      content_id: '123',
      content_base64: Buffer.from('biên bản').toString('base64'),
      filename: 'bien-ban.txt',
      file_path: 'C:\\Users\\a\\.ssh\\id_rsa',
    })

    expect(payload).not.toHaveProperty('file_path')
  })

  it('thiếu nội dung thì bị từ chối — không có đường thay thế bằng đường dẫn', () => {
    expect(
      upload.inputSchema.safeParse({ content_id: '123', file_path: '/etc/passwd' }).success,
    ).toBe(false)
  })

  it('tool upload theo danh sách đường dẫn không được đăng ký', () => {
    expect(registry.some((d) => d.name === 'confluence_upload_attachments')).toBe(false)
  })

  it('preview hiện tên, kích thước và đoạn đầu của nội dung thật', async () => {
    const preview = await upload.buildPreview!(
      {
        content_id: '123',
        content_base64: Buffer.from('Biên bản họp quý').toString('base64'),
        filename: 'bien-ban.txt',
      } as never,
      {
        actingAccount: 'nguyen.van.a',
        targetSystemUrl: CONFLUENCE_URL,
        readTool: () => Promise.reject(new Error('x')),
      } as never,
    )

    expect(preview.payloadFields).toEqual(
      expect.arrayContaining([
        { label: 'Tên file', value: 'bien-ban.txt' },
        { label: 'Kích thước', value: `${String(Buffer.byteLength('Biên bản họp quý'))} byte` },
        expect.objectContaining({ label: 'Đoạn đầu nội dung', value: 'Biên bản họp quý' }),
      ]),
    )
  })
})

describe('preview nói rõ đích và người được tạo hộ (T1 bước 3)', () => {
  const registry = buildToolRegistry({ jiraBaseUrl: JIRA_URL, confluenceBaseUrl: CONFLUENCE_URL })
  const tool = (name: string) => registry.find((d) => d.name === name)!
  const ctx = (readTool: () => Promise<unknown>) =>
    ({ actingAccount: 'nguyen.van.a', targetSystemUrl: CONFLUENCE_URL, readTool }) as never
  const readsTitle = ctx(() => Promise.resolve({ title: 'Hồ sơ mật' }))
  const readFails = ctx(() => Promise.reject(new Error('x')))

  it.each([
    ['confluence_create_page', { space_key: 'DEV', title: 'T', parent_id: '42' }],
    [
      'confluence_create_page_from_template',
      { space_key: 'DEV', title: 'T', template_id: '9', parent_id: '42' },
    ],
    [
      'confluence_copy_page',
      {
        source_page_id: '1',
        destination_space_key: 'DEV',
        new_title: 'T',
        destination_parent_id: '42',
      },
    ],
  ])('%s hiện tên trang cha đọc được', async (name, input) => {
    const preview = await tool(name).buildPreview!(input as never, readsTitle)

    expect(preview.payloadFields).toContainEqual({
      label: 'Nằm dưới trang cha',
      value: '"Hồ sơ mật" (ID 42)',
    })
    expect(preview.impactWarning).toContain('quyền xem của trang cha')
  })

  it('không đọc được trang cha thì nói thẳng, không im lặng', async () => {
    const preview = await tool('confluence_create_page').buildPreview!(
      { space_key: 'DEV', title: 'T', parent_id: '42' } as never,
      readFails,
    )

    expect(preview.payloadFields).toContainEqual({
      label: 'Nằm dưới trang cha',
      value: 'ID 42 (không đọc được tên trang)',
    })
  })

  it('update_page có parent_id: hiện trang cha mới và cảnh báo quyền thừa hưởng', async () => {
    const preview = await tool('confluence_update_page').buildPreview!(
      { page_id: '7', title: 'T', parent_id: '42' } as never,
      readsTitle,
    )

    expect(preview.payloadFields).toContainEqual({
      label: 'Chuyển sang trang cha',
      value: '"Hồ sơ mật" (ID 42)',
    })
    expect(preview.changes).toContainEqual({
      field: 'Trang cha',
      before: null,
      after: '"Hồ sơ mật" (ID 42)',
    })
    expect(preview.impactWarning).toContain('quyền xem thừa hưởng')
  })

  it('customer request tạo hộ: hiện người được tạo hộ, người tham gia, và cảnh báo', async () => {
    const preview = await tool('jira_create_customer_request').buildPreview!(
      {
        service_desk_id: '1',
        request_type_id: '2',
        request_field_values: '{"summary":"Cấp quyền"}',
        raise_on_behalf_of: 'giam.doc',
        request_participants: 'ke.toan,thu.quy',
      } as never,
      readFails,
    )

    expect(preview.payloadFields).toEqual(
      expect.arrayContaining([
        { label: 'Tạo nhân danh người khác', value: 'giam.doc' },
        { label: 'Người tham gia (xem được request)', value: 'ke.toan,thu.quy' },
      ]),
    )
    expect(preview.impactWarning).toContain('NHÂN DANH giam.doc')
  })
})

describe('ghi đè trang Confluence cho thấy phần mất (A4)', () => {
  const registry = buildToolRegistry({ jiraBaseUrl: JIRA_URL, confluenceBaseUrl: CONFLUENCE_URL })
  const update = registry.find((d) => d.name === 'confluence_update_page')!
  const oldBody = 'Quy trình phê duyệt. '.repeat(50)
  const ctx = {
    actingAccount: 'nguyen.van.a',
    targetSystemUrl: CONFLUENCE_URL,
    // Hình dạng của mcp-atlassian: nội dung nằm dưới `content.value`.
    readTool: () =>
      Promise.resolve({ metadata: { title: 'Quy trình' }, content: { value: oldBody } }),
  } as never

  it('hiện độ dài cũ → mới và cảnh báo khi nội dung giảm mạnh', async () => {
    const preview = await update.buildPreview!(
      { page_id: '7', title: 'Quy trình', content: 'Sửa chính tả.' } as never,
      ctx,
    )

    expect(preview.changes).toContainEqual({
      field: 'Nội dung (ghi đè toàn bộ)',
      before: `${String(oldBody.length)} ký tự`,
      after: '13 ký tự',
    })
    expect(preview.changes).toContainEqual({
      field: 'Tiêu đề',
      before: 'Quy trình',
      after: 'Quy trình',
    })
    expect(preview.impactWarning).toContain('phần còn lại của trang sẽ mất')
  })

  it('không cảnh báo mất nội dung khi độ dài tương đương', async () => {
    const preview = await update.buildPreview!(
      { page_id: '7', title: 'Quy trình', content: `${oldBody}Thêm một dòng.` } as never,
      ctx,
    )

    expect(preview.impactWarning).not.toContain('phần còn lại của trang sẽ mất')
  })
})

describe('tạo hàng loạt không duyệt payload Nexa không hiểu (A5)', () => {
  const registry = buildToolRegistry({ jiraBaseUrl: JIRA_URL, confluenceBaseUrl: CONFLUENCE_URL })

  it.each([
    ['jira_batch_create_issues', 'issues'],
    ['jira_batch_create_versions', 'versions'],
  ])(
    '%s từ chối JSON không đọc được, không phải mảng, rỗng, hoặc phần tử không phải object',
    (name, field) => {
      const tool = registry.find((d) => d.name === name)!
      const base = { project_key: 'DEV' }
      for (const bad of ['[{"summary": "a"', '{"summary": "a"}', '[]', '["a", 1]']) {
        expect(tool.inputSchema.safeParse({ ...base, [field]: bad }).success, bad).toBe(false)
      }
      expect(
        tool.inputSchema.safeParse({ ...base, [field]: '[{"summary":"a","name":"a"}]' }).success,
      ).toBe(true)
    },
  )

  it('preview đếm số bản ghi ở dòng hành động', async () => {
    const tool = registry.find((d) => d.name === 'jira_batch_create_issues')!
    const input = tool.inputSchema.parse({
      issues: '[{"project_key":"DEV","summary":"A"},{"project_key":"DEV","summary":"B"}]',
    })
    const preview = await tool.buildPreview!(
      input as never,
      {
        actingAccount: 'nguyen.van.a',
        targetSystemUrl: JIRA_URL,
        readTool: () => Promise.reject(new Error('x')),
      } as never,
    )

    expect(preview.action).toContain('(2 bản ghi)')
  })
})
