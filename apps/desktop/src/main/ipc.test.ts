import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ERROR_CODES,
  IPC_SCHEMAS,
  NexaError,
  type Envelope,
  type IpcChannel,
} from '@nexa/shared-types'
import { Logger, MemorySink } from '@nexa/observability'
import type { ChatController } from './chat-controller.js'
import type { NexaServices } from './services.js'
import type * as ServicesModule from './services.js'

type RegisteredHandler = (_event: unknown, rawInput: unknown) => Promise<Envelope<unknown>>

type MemoryFact = {
  readonly id: string
  readonly profileId: string
  readonly content: string
  readonly kind: 'identity' | 'preference' | 'goal' | 'constraint' | 'note'
  readonly scope: 'global' | 'conversation'
  readonly sharingPolicy: 'internal_only' | 'allow_external'
  readonly status: 'active' | 'archived'
  readonly sourceConversationId: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly lastConfirmedAt: string | null
  readonly expiresAt: string | null
}

type Commitment = {
  readonly id: string
  readonly profileId: string
  readonly title: string
  readonly nextAction: string | null
  readonly status: 'active' | 'blocked' | 'paused' | 'completed'
  readonly dueAt: string | null
  readonly checkInAt: string | null
  readonly completedAt: string | null
  readonly sourceConversationId: string | null
  readonly caseId: string | null
  readonly dataScope: 'standard' | 'internal_only'
  readonly createdAt: string
  readonly updatedAt: string
}

const electronMock = vi.hoisted(() => ({
  handle: vi.fn(),
}))

vi.mock('electron', () => ({
  ipcMain: { handle: electronMock.handle },
  app: { getVersion: () => '0.1.0-test' },
}))

// Builder Redmine giữ hành vi thật (harness không có kết nối ⇒ null); test vòng đời MCP chỉ đè
// một lần bằng `mockReturnValueOnce` để có server giả.
vi.mock('./services.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ServicesModule>()
  return { ...actual, buildRedmineServer: vi.fn(actual.buildRedmineServer) }
})

const { registerIpc } = await import('./ipc.js')
const { buildRedmineServer } = await import('./services.js')

function fakeWorkServer(): {
  isLifecycleBusy: boolean
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
} {
  return { isLifecycleBusy: false, start: vi.fn(), stop: vi.fn() }
}

const CONVERSATION_ID = '00000000-0000-4000-8000-000000000001'
const AGENT_ID = '00000000-0000-4000-8000-0000000000a1'
const BA_DOCUMENT_ID = '00000000-0000-4000-8000-0000000000ba'
const FILE_TOKEN = '00000000-0000-4000-8000-0000000000f1'
const BANK_CASE_ID = '00000000-0000-4000-8000-0000000000bc'

function makeAgent(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: AGENT_ID,
    profileId: 'profile-test',
    name: 'Trợ lý BA',
    icon: '📝',
    instructions: '',
    toolCeiling: 'all',
    localGroups: { commitments: true, baWorkbench: true },
    modelId: null,
    modelProvider: null,
    archived: false,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...over,
  }
}

function registerHarness(
  getWindow: () => unknown = () => null,
  allowDirectOpenAi = true,
): {
  readonly handlers: Map<string, RegisteredHandler>
  readonly chatSend: ReturnType<typeof vi.fn>
  readonly chatCancel: ReturnType<typeof vi.fn>
  readonly conversationDelete: ReturnType<typeof vi.fn>
  readonly conversationCreate: ReturnType<typeof vi.fn>
  readonly isConversationActive: ReturnType<typeof vi.fn>
  readonly documentsProcess: ReturnType<typeof vi.fn>
  readonly fileWriterSave: ReturnType<typeof vi.fn>
  readonly briefingInvalidate: ReturnType<typeof vi.fn>
  readonly baExtractionRun: ReturnType<typeof vi.fn>
  readonly bankExtract: ReturnType<typeof vi.fn>
  readonly modelResolve: ReturnType<typeof vi.fn>
  readonly connectionSave: ReturnType<typeof vi.fn>
  readonly connectionDelete: ReturnType<typeof vi.fn>
  readonly chatGptStatus: ReturnType<typeof vi.fn>
  readonly chatGptModels: ReturnType<typeof vi.fn>
  readonly chatGptLogin: ReturnType<typeof vi.fn>
  readonly chatGptLogout: ReturnType<typeof vi.fn>
  readonly chatGptPurgeLocalData: ReturnType<typeof vi.fn>
  readonly chatGptResolveModel: ReturnType<typeof vi.fn>
  readonly agentGet: ReturnType<typeof vi.fn>
  readonly agentList: ReturnType<typeof vi.fn>
  readonly agentCreate: ReturnType<typeof vi.fn>
  readonly agentUpdate: ReturnType<typeof vi.fn>
  readonly agentArchive: ReturnType<typeof vi.fn>
  readonly agentRestore: ReturnType<typeof vi.fn>
  readonly agentDelete: ReturnType<typeof vi.fn>
  readonly conversationGet: ReturnType<typeof vi.fn>
  readonly conversationIsOwnedBy: ReturnType<typeof vi.fn>
  readonly conversationSetAgent: ReturnType<typeof vi.fn>
  readonly conversationSetModel: ReturnType<typeof vi.fn>
  readonly memoryGet: ReturnType<typeof vi.fn>
  readonly memoryList: ReturnType<typeof vi.fn>
  readonly memoryCreate: ReturnType<typeof vi.fn>
  readonly memoryUpdate: ReturnType<typeof vi.fn>
  readonly memoryArchive: ReturnType<typeof vi.fn>
  readonly memoryRestore: ReturnType<typeof vi.fn>
  readonly memoryDelete: ReturnType<typeof vi.fn>
  readonly commitmentGet: ReturnType<typeof vi.fn>
  readonly commitmentList: ReturnType<typeof vi.fn>
  readonly commitmentCreate: ReturnType<typeof vi.fn>
  readonly commitmentUpdate: ReturnType<typeof vi.fn>
  readonly commitmentDelete: ReturnType<typeof vi.fn>
  readonly checkInGet: ReturnType<typeof vi.fn>
  readonly checkInsList: ReturnType<typeof vi.fn>
  readonly checkInsRespond: ReturnType<typeof vi.fn>
  readonly checkInsUnmute: ReturnType<typeof vi.fn>
  readonly checkInsReconcile: ReturnType<typeof vi.fn>
  readonly checkInsReconfigure: ReturnType<typeof vi.fn>
  readonly activityRecord: ReturnType<typeof vi.fn>
  readonly activityList: ReturnType<typeof vi.fn>
  readonly settingsUpdate: ReturnType<typeof vi.fn>
  readonly purgeProfile: ReturnType<typeof vi.fn>
  readonly purgeAllSecrets: ReturnType<typeof vi.fn>
  readonly searchClear: ReturnType<typeof vi.fn>
  readonly mcpStop: ReturnType<typeof vi.fn>
  readonly mcp: { isLifecycleBusy: boolean; stop: ReturnType<typeof vi.fn> }
  readonly services: NexaServices
  readonly sink: MemorySink
} {
  const sink = new MemorySink()
  const chatSend = vi.fn()
  const chatCancel = vi.fn()
  const conversationDelete = vi.fn()
  const conversationCreate = vi.fn((...args: unknown[]) => args)
  const isConversationActive = vi.fn(() => false)
  const modelResolve = vi.fn((modelId: string, provider: string) => ({ modelId, provider }))
  const connectionSave = vi.fn((input) => input)
  const connectionDelete = vi.fn()
  const chatGptStatus = vi.fn(() => ({
    appServerAvailable: true,
    authenticated: false,
    email: null,
    planType: null,
    rateLimit: null,
  }))
  const chatGptModels = vi.fn(() => [
    {
      id: 'gpt-5.6-sol',
      modelId: 'gpt-5.6-sol',
      displayName: 'GPT-5.6 Sol',
      isDefault: true,
      defaultReasoningEffort: 'low',
      supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'Fast' }],
      inputModalities: ['text', 'image'],
    },
  ])
  const chatGptLogin = vi.fn(() => ({
    appServerAvailable: true,
    authenticated: true,
    email: 'user@example.com',
    planType: 'plus',
    rateLimit: null,
  }))
  const chatGptPurgeLocalData = vi.fn(async () => undefined)
  const chatGptLogout = vi.fn(() => ({
    appServerAvailable: true,
    authenticated: false,
    email: null,
    planType: null,
    rateLimit: null,
  }))
  const chatGptResolveModel = vi.fn((modelId: string) => ({
    id: modelId,
    modelId,
    displayName: modelId,
    isDefault: true,
    defaultReasoningEffort: 'low',
    supportedReasoningEfforts: [],
    inputModalities: ['text'],
  }))
  const agentGet = vi.fn()
  const agentList = vi.fn(() => [])
  const agentCreate = vi.fn((input) => ({ ...makeAgent(), ...input }))
  const agentUpdate = vi.fn((id: string, patch: Record<string, unknown>) => ({
    ...makeAgent({ id }),
    ...patch,
  }))
  const agentArchive = vi.fn((id: string) => ({ ...makeAgent({ id }), archived: true }))
  const agentRestore = vi.fn((id: string) => ({ ...makeAgent({ id }), archived: false }))
  const agentDelete = vi.fn()
  const conversationGet = vi.fn(() => ({ id: CONVERSATION_ID, agentId: null }))
  const conversationIsOwnedBy = vi.fn(() => true)
  const conversationSetAgent = vi.fn()
  const conversationSetModel = vi.fn()
  const memoryGet = vi.fn()
  const memoryList = vi.fn(() => [])
  const memoryCreate = vi.fn((input) => ({ ...makeMemoryFact(), ...input }))
  const memoryUpdate = vi.fn((id: string, patch: Record<string, unknown>) => ({
    ...makeMemoryFact({ id }),
    ...patch,
  }))
  const memoryArchive = vi.fn((id: string) => ({ ...makeMemoryFact({ id }), status: 'archived' }))
  const memoryRestore = vi.fn((id: string) => ({ ...makeMemoryFact({ id }), status: 'active' }))
  const memoryDelete = vi.fn()
  const commitmentGet = vi.fn()
  const commitmentList = vi.fn(() => [])
  const commitmentCreate = vi.fn((input) => ({ ...makeCommitment(), ...input }))
  const commitmentUpdate = vi.fn((id: string, patch: Record<string, unknown>) => ({
    ...makeCommitment({ id }),
    ...patch,
  }))
  const commitmentDelete = vi.fn()
  const checkInGet = vi.fn()
  const checkInsList = vi.fn(() => ({ enabled: false, suggestions: [] }))
  const checkInsRespond = vi.fn()
  const checkInsUnmute = vi.fn()
  const checkInsReconcile = vi.fn()
  const checkInsReconfigure = vi.fn()
  const activityRecord = vi.fn((input) => input)
  const activityList = vi.fn(() => [])
  const settingsUpdate = vi.fn((patch) => patch)
  const purgeProfile = vi.fn()
  const purgeAllSecrets = vi.fn()
  const searchClear = vi.fn()
  const mcpStop = vi.fn()
  const mcp = { isLifecycleBusy: false, stop: mcpStop }
  /**
   * Luồng tài liệu nghiệp vụ, đủ để chạm tới chốt chặn "ảnh không có văn bản".
   *
   * `documentsProcess` trả về ĐÚNG hình dạng mà `DocumentProcessor` trả cho một tấm ảnh: text
   * rỗng, chunks rỗng, và một khối `image`.
   */
  const documentsProcess = vi.fn()
  const filesResolve = vi.fn(() => [{ path: '/tmp/x', fileName: 'x', sizeBytes: 1 }])
  const filesReleaseAll = vi.fn()
  const fileWriterSave = vi.fn(async () => ({ saved: true, fileName: 'a.drawio' }))
  const briefingInvalidate = vi.fn()
  const bankExtract = vi.fn(() => ({ documentType: 'other', fields: [], needsReview: true }))
  const baExtractionRun = vi.fn(() => ({
    model: { items: [], links: [] },
    nearDuplicates: [],
    potentialContradictions: [],
    mergedCount: 0,
    needsReviewCount: 0,
  }))
  const services = {
    logger: new Logger({ sink, minLevel: 'debug' }),
    profileId: 'profile-test',
    policy: { allowDirectOpenAi },
    chatgpt: {
      status: chatGptStatus,
      models: chatGptModels,
      login: chatGptLogin,
      logout: chatGptLogout,
      purgeLocalData: chatGptPurgeLocalData,
      resolveModel: chatGptResolveModel,
    },
    conversations: {
      create: conversationCreate,
      delete: conversationDelete,
      get: conversationGet,
      isOwnedBy: conversationIsOwnedBy,
      setAgent: conversationSetAgent,
      setModel: conversationSetModel,
    },
    agents: {
      get: agentGet,
      list: agentList,
      create: agentCreate,
      update: agentUpdate,
      archive: agentArchive,
      restore: agentRestore,
      delete: agentDelete,
    },
    memory: {
      get: memoryGet,
      list: memoryList,
      create: memoryCreate,
      update: memoryUpdate,
      archive: memoryArchive,
      restore: memoryRestore,
      delete: memoryDelete,
    },
    commitments: {
      get: commitmentGet,
      list: commitmentList,
      create: commitmentCreate,
      update: commitmentUpdate,
      delete: commitmentDelete,
    },
    checkInState: { get: checkInGet },
    checkIns: {
      list: checkInsList,
      respond: checkInsRespond,
      unmute: checkInsUnmute,
      reconcile: checkInsReconcile,
      reconfigure: checkInsReconfigure,
    },
    activity: { record: activityRecord, list: activityList },
    settings: {
      get: vi.fn(() => ({
        proactiveCheckInsEnabled: false,
        llmTimeoutMs: 120_000,
        features: { baWorkbench: true },
      })),
      update: settingsUpdate,
    },
    models: { resolveForConversation: modelResolve },
    documents: { process: documentsProcess },
    files: { resolve: filesResolve, releaseAll: filesReleaseAll, release: vi.fn() },
    fileWriter: { save: fileWriterSave },
    briefing: { invalidate: briefingInvalidate },
    baDocuments: { get: vi.fn(() => ({ id: BA_DOCUMENT_ID, profileId: 'profile-test' })) },
    baExtraction: { run: baExtractionRun },
    bankChecklists: {
      get: vi.fn(() => ({ id: BANK_CASE_ID, profileId: 'profile-test' })),
      addDocument: vi.fn(() => ({ id: 'evidence-1', sourcePathHash: 'x' })),
    },
    bankChecklist: { extract: bankExtract },
    connections: { save: connectionSave, delete: connectionDelete, get: vi.fn(() => null) },
    store: { purgeProfile },
    search: { clear: searchClear },
    security: { purgeAllSecrets },
    mcp,
  } as unknown as NexaServices
  const chat = {
    send: chatSend,
    cancel: chatCancel,
    isConversationActive,
  } as unknown as ChatController

  registerIpc({ services, chat, getWindow: getWindow as never, onMcpStatus: vi.fn() })

  return {
    handlers: new Map(electronMock.handle.mock.calls as Array<[IpcChannel, RegisteredHandler]>),
    chatSend,
    chatCancel,
    conversationDelete,
    conversationCreate,
    isConversationActive,
    documentsProcess,
    fileWriterSave,
    briefingInvalidate,
    baExtractionRun,
    bankExtract,
    modelResolve,
    connectionSave,
    connectionDelete,
    chatGptStatus,
    chatGptModels,
    chatGptLogin,
    chatGptLogout,
    chatGptPurgeLocalData,
    chatGptResolveModel,
    agentGet,
    agentList,
    agentCreate,
    agentUpdate,
    agentArchive,
    agentRestore,
    agentDelete,
    conversationGet,
    conversationIsOwnedBy,
    conversationSetAgent,
    conversationSetModel,
    memoryGet,
    memoryList,
    memoryCreate,
    memoryUpdate,
    memoryArchive,
    memoryRestore,
    memoryDelete,
    commitmentGet,
    commitmentList,
    commitmentCreate,
    commitmentUpdate,
    commitmentDelete,
    checkInGet,
    checkInsList,
    checkInsRespond,
    checkInsUnmute,
    checkInsReconcile,
    checkInsReconfigure,
    activityRecord,
    activityList,
    settingsUpdate,
    purgeProfile,
    purgeAllSecrets,
    searchClear,
    mcpStop,
    mcp,
    services,
    sink,
  }
}

function makeMemoryFact(overrides: Partial<MemoryFact> = {}): MemoryFact {
  return {
    id: '00000000-0000-4000-8000-000000000111',
    profileId: 'profile-test',
    content: 'Remember this',
    kind: 'preference',
    scope: 'global',
    sharingPolicy: 'internal_only',
    status: 'active',
    sourceConversationId: null,
    createdAt: '2026-08-26T00:00:00.000Z',
    updatedAt: '2026-08-26T00:00:00.000Z',
    lastConfirmedAt: null,
    expiresAt: null,
    ...overrides,
  }
}

function makeCommitment(overrides: Partial<Commitment> = {}): Commitment {
  return {
    id: '00000000-0000-4000-8000-000000000333',
    profileId: 'profile-test',
    title: 'Ship the pilot',
    nextAction: 'Review the UAT list',
    status: 'active',
    dueAt: null,
    checkInAt: null,
    completedAt: null,
    sourceConversationId: null,
    caseId: null,
    dataScope: 'standard',
    createdAt: '2026-08-27T00:00:00.000Z',
    updatedAt: '2026-08-27T00:00:00.000Z',
    ...overrides,
  }
}

beforeEach(() => {
  electronMock.handle.mockReset()
})

describe('registerIpc', () => {
  it('đăng ký đúng một handler cho mọi channel đã khai báo', () => {
    const h = registerHarness()
    expect(h.handlers.size).toBe(Object.keys(IPC_SCHEMAS).length)
    expect([...h.handlers.keys()].sort()).toEqual(Object.keys(IPC_SCHEMAS).sort())
  })

  it('từ chối payload sai mà chỉ log tên trường, không log giá trị', async () => {
    const h = registerHarness()
    const rawInput = {
      conversationId: 'not-a-uuid',
      content: 'nội dung tuyệt mật',
      fileTokens: [],
    }

    const result = await h.handlers.get('chat:send')?.({}, rawInput)

    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.chatSend).not.toHaveBeenCalled()
    expect(h.sink.records).toContainEqual(
      expect.objectContaining({
        event: 'ipc-validation-failed',
        fields: expect.objectContaining({
          channel: 'chat:send',
          invalidFields: ['conversationId'],
        }),
      }),
    )
    expect(h.sink.asText()).not.toContain('nội dung tuyệt mật')
    expect(h.sink.asText()).not.toContain('not-a-uuid')
  })

  it('bọc lỗi handler thành envelope an toàn và không log message upstream', async () => {
    const h = registerHarness()
    h.chatSend.mockRejectedValueOnce(new Error('Bearer secret-token-that-must-not-leak'))

    const result = await h.handlers.get('chat:send')?.(
      {},
      {
        conversationId: '00000000-0000-4000-8000-000000000001',
        content: 'Xin chào',
        fileTokens: [],
      },
    )

    expect(result).toMatchObject({ error: { code: ERROR_CODES.INTERNAL_ERROR } })
    expect(h.sink.asText()).not.toContain('secret-token-that-must-not-leak')
    expect(h.sink.records).toContainEqual(
      expect.objectContaining({
        event: 'ipc-handler-failed',
        fields: expect.objectContaining({ channel: 'chat:send', errorCode: 'INTERNAL_ERROR' }),
      }),
    )
  })

  it('từ chối ảnh ở luồng tài liệu nghiệp vụ — nó chỉ đọc văn bản trích xuất', async () => {
    const h = registerHarness()
    // Đúng hình dạng DocumentProcessor trả về cho một tấm ảnh.
    h.documentsProcess.mockResolvedValue([
      {
        fileName: 'so-do.png',
        kind: 'image',
        sizeBytes: 2_048,
        sourcePathHash: 'a'.repeat(64),
        text: '',
        chunks: [],
        charCount: 0,
        estimatedTokens: 765,
        truncated: false,
        image: {
          mediaType: 'image/png',
          dataBase64: 'AAAA',
          byteSize: 3,
          width: 64,
          height: 64,
          metadataStripped: true,
        },
      },
    ])

    const result = await h.handlers.get('ba:document:extract')?.(
      {},
      { id: BA_DOCUMENT_ID, fileToken: FILE_TOKEN },
    )

    // Nếu để lọt, model nhận một tài liệu TRỐNG và trả về kết quả trông vẫn hợp lý — không ai
    // biết nó chưa đọc gì. Đây cũng là thứ giữ phần ảnh của Nghiệp vụ đứng yên (OPEN-QUESTIONS I1).
    expect(result).toMatchObject({ error: { code: ERROR_CODES.DOCUMENT_REQUIRES_TEXT } })
    expect(h.baExtractionRun).not.toHaveBeenCalled()
  })

  it('từ chối ảnh ở luồng hồ sơ chứng từ — cùng một chốt chặn, hai call site', async () => {
    const h = registerHarness()
    h.documentsProcess.mockResolvedValue([
      {
        fileName: 'cmnd.png',
        kind: 'image',
        sizeBytes: 2_048,
        sourcePathHash: 'c'.repeat(64),
        text: '',
        chunks: [],
        charCount: 0,
        estimatedTokens: 765,
        truncated: false,
        image: {
          mediaType: 'image/png',
          dataBase64: 'AAAA',
          byteSize: 3,
          width: 64,
          height: 64,
          metadataStripped: true,
        },
      },
    ])

    const result = await h.handlers.get('ba:checklist:ingest')?.(
      {},
      { id: BANK_CASE_ID, fileToken: FILE_TOKEN },
    )

    expect(result).toMatchObject({ error: { code: ERROR_CODES.DOCUMENT_REQUIRES_TEXT } })
    expect(h.bankExtract).not.toHaveBeenCalled()
  })

  it('vẫn nhận tài liệu văn bản ở đúng luồng đó', async () => {
    const h = registerHarness()
    h.documentsProcess.mockResolvedValue([
      {
        fileName: 'dac-ta.docx',
        kind: 'docx',
        sizeBytes: 4_096,
        sourcePathHash: 'b'.repeat(64),
        text: 'Khách hàng đặt đơn.',
        chunks: [],
        charCount: 19,
        estimatedTokens: 5,
        truncated: false,
      },
    ])

    await h.handlers.get('ba:document:extract')?.({}, { id: BA_DOCUMENT_ID, fileToken: FILE_TOKEN })

    expect(h.baExtractionRun).toHaveBeenCalledWith(BA_DOCUMENT_ID, 'Khách hàng đặt đơn.')
  })

  it('file picker thất bại an toàn khi cửa sổ đã đóng', async () => {
    const h = registerHarness(() => null)

    const result = await h.handlers.get('file:pick')?.({}, {})

    expect(result).toMatchObject({ error: { code: ERROR_CODES.INTERNAL_ERROR } })
  })

  it('file:save thất bại an toàn khi cửa sổ đã đóng và không gọi writer', async () => {
    const h = registerHarness(() => null)

    const result = await h.handlers.get('file:save')?.(
      {},
      { fileName: 'a.drawio', format: 'drawio', content: '<mxfile/>' },
    )

    expect(result).toMatchObject({ error: { code: ERROR_CODES.INTERNAL_ERROR } })
    expect(h.fileWriterSave).not.toHaveBeenCalled()
  })

  it('file:save chuyển cửa sổ và input đã xác thực cho FileWriter', async () => {
    const window = { id: 'main-window' }
    const h = registerHarness(() => window)
    const input = { fileName: 'a.drawio', format: 'drawio', content: '<mxfile/>' }

    const result = await h.handlers.get('file:save')?.({}, input)

    expect(h.fileWriterSave).toHaveBeenCalledWith(window, input)
    expect(result).toMatchObject({ data: { saved: true } })
  })

  it('file:save từ chối payload sai trước khi chạm FileWriter', async () => {
    const h = registerHarness(() => ({ id: 'main-window' }))

    const result = await h.handlers.get('file:save')?.(
      {},
      { fileName: '', format: 'drawio', content: '<mxfile/>' },
    )

    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.fileWriterSave).not.toHaveBeenCalled()
  })

  it('trả success envelope và chuyển đúng request id cho chat cancel', async () => {
    const h = registerHarness()

    const result = await h.handlers.get('chat:cancel')?.({}, { requestId: 'request-123' })

    expect(h.chatCancel).toHaveBeenCalledWith('request-123')
    expect(result).toMatchObject({ data: { ok: true }, meta: { source: 'local' } })
    expect(result?.request_id).toEqual(expect.any(String))
  })

  it('không xoá hội thoại khi lượt chat của nó còn hoạt động', async () => {
    const h = registerHarness()
    const conversationId = '00000000-0000-4000-8000-000000000001'
    h.isConversationActive.mockReturnValueOnce(true)

    const result = await h.handlers.get('conversation:delete')?.({}, { id: conversationId })

    expect(h.isConversationActive).toHaveBeenCalledWith(conversationId)
    expect(h.conversationDelete).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: { code: ERROR_CODES.OPERATION_ALREADY_RUNNING } })
  })

  it('không ghi thay đổi kết nối Atlassian khi một MCP tool còn chạy', async () => {
    const h = registerHarness()
    h.mcp.isLifecycleBusy = true

    const result = await h.handlers.get('connection:save')?.(
      {},
      {
        type: 'jira',
        baseUrl: 'https://jira.internal',
        username: 'tester',
        secret: 'PAT-never-persisted',
        enabled: true,
      },
    )

    expect(h.connectionSave).not.toHaveBeenCalled()
    expect(h.mcpStop).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: { code: ERROR_CODES.OPERATION_ALREADY_RUNNING } })
  })

  it('không rebuild MCP khi chỉ lưu kết nối OpenAI', async () => {
    const h = registerHarness()
    const input = {
      type: 'openai',
      baseUrl: 'https://api.openai.com',
      username: null,
      secret: 'sk-test',
      enabled: true,
    }

    const result = await h.handlers.get('connection:save')?.({}, input)

    expect(h.connectionSave).toHaveBeenCalledWith(input)
    expect(h.mcpStop).not.toHaveBeenCalled()
    expect(result).toMatchObject({ data: input })
  })

  it.each(['redmine', 'mcpGateway'])(
    'dọn cache bản tin khi lưu kết nối %s — bản tin lấy việc từ Redmine',
    async (type) => {
      const h = registerHarness()

      await h.handlers.get('connection:save')?.(
        {},
        { type, baseUrl: 'https://redmine.corp.local', username: null, secret: 'k', enabled: true },
      )

      expect(h.briefingInvalidate).toHaveBeenCalledTimes(1)
    },
  )

  it('dọn cache bản tin khi xoá kết nối Redmine', async () => {
    const h = registerHarness()

    await h.handlers.get('connection:delete')?.({}, { type: 'redmine' })

    expect(h.briefingInvalidate).toHaveBeenCalledTimes(1)
  })

  it('không dọn cache bản tin khi lưu kết nối không liên quan tới Redmine', async () => {
    const h = registerHarness()

    await h.handlers.get('connection:save')?.(
      {},
      {
        type: 'xwiki',
        baseUrl: 'https://wiki.corp.local',
        username: null,
        secret: 'k',
        enabled: true,
      },
    )

    expect(h.briefingInvalidate).not.toHaveBeenCalled()
  })

  it('định tuyến đăng nhập ChatGPT qua service main-process', async () => {
    const h = registerHarness()

    const result = await h.handlers.get('chatgpt:login')?.({}, {})
    const models = await h.handlers.get('chatgpt:models')?.({}, {})

    expect(h.chatGptLogin).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ data: { authenticated: true, planType: 'plus' } })
    expect(h.chatGptModels).toHaveBeenCalledOnce()
    expect(models).toMatchObject({ data: [{ modelId: 'gpt-5.6-sol', isDefault: true }] })
  })

  // Cổng policy nằm trong `ChatGptAccountService` (trục 4, K3); IPC chỉ phải truyền lỗi ra.
  it('chặn đăng nhập ChatGPT theo policy nhưng vẫn cho đăng xuất', async () => {
    const h = registerHarness(() => null, false)
    h.chatGptLogin.mockRejectedValue(new NexaError(ERROR_CODES.PROVIDER_DISABLED_BY_POLICY))
    h.chatGptModels.mockRejectedValue(new NexaError(ERROR_CODES.PROVIDER_DISABLED_BY_POLICY))

    const login = await h.handlers.get('chatgpt:login')?.({}, {})
    const models = await h.handlers.get('chatgpt:models')?.({}, {})
    const logout = await h.handlers.get('chatgpt:logout')?.({}, {})

    expect(login).toMatchObject({ error: { code: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY } })
    expect(models).toMatchObject({ error: { code: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY } })
    expect(h.chatGptLogout).toHaveBeenCalledOnce()
    expect(logout).toMatchObject({
      data: { authenticated: false },
    })
  })

  it('không restart MCP thủ công khi lifecycle đang bận', async () => {
    const h = registerHarness()
    h.mcp.isLifecycleBusy = true

    const result = await h.handlers.get('mcp:restart')?.({}, {})

    expect(h.mcpStop).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: { code: ERROR_CODES.OPERATION_ALREADY_RUNNING } })
  })

  it('không cho thao tác cấu hình thứ hai chạy chen vào lúc MCP đang rebuild', async () => {
    const h = registerHarness()
    let finishStop: (() => void) | undefined
    h.mcpStop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishStop = resolve
        }),
    )

    const restart = h.handlers.get('mcp:restart')?.({}, {})
    await vi.waitFor(() => expect(h.mcpStop).toHaveBeenCalledOnce())

    const concurrentSave = await h.handlers.get('connection:save')?.(
      {},
      {
        type: 'jira',
        baseUrl: 'https://jira.internal',
        username: 'tester',
        secret: 'PAT-never-persisted',
        enabled: true,
      },
    )

    expect(h.connectionSave).not.toHaveBeenCalled()
    expect(concurrentSave).toMatchObject({
      error: { code: ERROR_CODES.OPERATION_ALREADY_RUNNING },
    })

    finishStop?.()
    await expect(restart).resolves.toMatchObject({ data: { state: 'stopped' } })
  })

  const workInput = (type: string) => ({
    type,
    baseUrl: 'https://work.corp.local',
    username: type === 'jira' ? 'tester' : null,
    secret: 'k',
    enabled: true,
  })

  it('lỗi start của source Redmine không chặn việc lưu cấu hình', async () => {
    const h = registerHarness()
    const next = fakeWorkServer()
    next.start.mockRejectedValueOnce(new Error('gateway down'))
    vi.mocked(buildRedmineServer).mockReturnValueOnce(next as never)

    const result = await h.handlers.get('connection:save')?.({}, workInput('redmine'))

    expect(h.connectionSave).toHaveBeenCalledWith(workInput('redmine'))
    expect(next.start).toHaveBeenCalledOnce()
    expect(h.services.redmine).toBe(next)
    expect(h.briefingInvalidate).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ data: workInput('redmine') })
  })

  it('rút source Redmine cũ ra trước khi chờ nó dừng và chặn thao tác thứ hai tới khi xong', async () => {
    const h = registerHarness()
    const previous = fakeWorkServer()
    let finishStop: (() => void) | undefined
    previous.stop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishStop = resolve
        }),
    )
    h.services.redmine = previous as never

    const save = h.handlers.get('connection:save')?.({}, workInput('redmine'))
    await vi.waitFor(() => expect(previous.stop).toHaveBeenCalledOnce())
    expect(h.services.redmine).toBeNull()

    const concurrent = await h.handlers.get('connection:save')?.({}, workInput('xwiki'))
    expect(concurrent).toMatchObject({ error: { code: ERROR_CODES.OPERATION_ALREADY_RUNNING } })
    expect(h.connectionSave).toHaveBeenCalledTimes(1)

    finishStop?.()
    await expect(save).resolves.toMatchObject({ data: workInput('redmine') })
    const after = await h.handlers.get('connection:save')?.({}, workInput('xwiki'))
    expect(after).toMatchObject({ data: workInput('xwiki') })
  })

  it.each([
    ['jira', { atlassian: true, redmine: false, xwiki: false }],
    ['mcpGateway', { atlassian: true, redmine: true, xwiki: false }],
    ['redmine', { atlassian: false, redmine: true, xwiki: false }],
    ['xwiki', { atlassian: false, redmine: false, xwiki: true }],
    ['openai', { atlassian: false, redmine: false, xwiki: false }],
  ])('lưu kết nối %s chỉ dựng lại đúng source bị ảnh hưởng', async (type, expected) => {
    const h = registerHarness()
    const redmine = fakeWorkServer()
    const xwiki = fakeWorkServer()
    h.services.redmine = redmine as never
    h.services.xwiki = xwiki as never

    await h.handlers.get('connection:save')?.({}, workInput(type))

    expect({
      atlassian: h.mcpStop.mock.calls.length > 0,
      redmine: redmine.stop.mock.calls.length > 0,
      xwiki: xwiki.stop.mock.calls.length > 0,
    }).toEqual(expected)
  })

  it.each([
    ['ba:knowledge:delete', 'baKnowledge'],
    ['ba:document:delete', 'baDocuments'],
    ['ba:checklist:delete', 'bankChecklists'],
  ])('%s từ chối bản ghi của profile khác trước khi ghi', async (channel, repo) => {
    const h = registerHarness()
    const store = {
      get: vi.fn(() => ({ id: BA_DOCUMENT_ID, profileId: 'profile-other' })),
      delete: vi.fn(),
    }
    Object.assign(h.services, { [repo]: store })

    const result = await h.handlers.get(channel)?.({}, { id: BA_DOCUMENT_ID })

    expect(store.get).toHaveBeenCalledWith(BA_DOCUMENT_ID)
    expect(store.delete).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
  })

  it('chặn namespace ba:* theo cờ trước cả khi tra bản ghi', async () => {
    const h = registerHarness()
    const store = { get: vi.fn(() => ({ id: BA_DOCUMENT_ID, profileId: 'profile-test' })) }
    Object.assign(h.services, {
      baDocuments: store,
      settings: { get: () => ({ features: { baWorkbench: false } }) },
    })

    const result = await h.handlers.get('ba:document:read')?.({}, { id: BA_DOCUMENT_ID })

    expect(store.get).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
  })

  it('restart MCP thủ công dựng lại cả bốn source', async () => {
    const h = registerHarness()
    const redmine = fakeWorkServer()
    const xwiki = fakeWorkServer()
    const sdp = fakeWorkServer()
    h.services.redmine = redmine as never
    h.services.xwiki = xwiki as never
    h.services.sdp = sdp as never

    await h.handlers.get('mcp:restart')?.({}, {})

    expect(h.mcpStop).toHaveBeenCalledOnce()
    expect(redmine.stop).toHaveBeenCalledOnce()
    expect(xwiki.stop).toHaveBeenCalledOnce()
    expect(sdp.stop).toHaveBeenCalledOnce()
    // Redmine và SDP đều nuôi bản tin: mỗi source dựng lại dọn cache một lần.
    expect(h.briefingInvalidate).toHaveBeenCalledTimes(2)
  })

  it('m365: status/connect/disconnect chỉ trả trạng thái, không token; đổi kết nối dọn bản tin', async () => {
    const h = registerHarness()
    const connected = {
      state: 'connected' as const,
      account: { name: 'Nguyễn A', username: 'a.nguyen@corp.vn' },
    }
    const auth = {
      status: { state: 'disconnected' as const },
      connect: vi.fn(() => Promise.resolve(connected)),
      disconnect: vi.fn(() => Promise.resolve({ state: 'disconnected' as const })),
    }
    h.services.m365 = { auth } as never

    expect(await h.handlers.get('m365:status')?.({}, {})).toMatchObject({
      data: { state: 'disconnected' },
    })
    const result = await h.handlers.get('m365:connect')?.({}, { accessToken: 'bi-bo-qua' })
    expect(result).toMatchObject({ data: connected })
    expect(JSON.stringify(result)).not.toMatch(/token/i)
    expect(auth.connect).toHaveBeenCalledOnce()
    await h.handlers.get('m365:disconnect')?.({}, {})
    expect(auth.disconnect).toHaveBeenCalledOnce()
    expect(h.briefingInvalidate).toHaveBeenCalledTimes(2)
  })

  it('m365: broker còn đang nạp thì connect báo M365_NOT_CONFIGURED', async () => {
    const h = registerHarness()
    h.services.m365 = null
    expect(await h.handlers.get('m365:status')?.({}, {})).toMatchObject({
      data: { state: 'connecting' },
    })
    expect(await h.handlers.get('m365:connect')?.({}, {})).toMatchObject({
      error: { code: ERROR_CODES.M365_NOT_CONFIGURED },
    })
  })

  it('xác thực policy/model trước khi tạo hội thoại gắn provider', async () => {
    const h = registerHarness()
    h.modelResolve.mockImplementationOnce(() => {
      throw new NexaError(ERROR_CODES.PROVIDER_DISABLED_BY_POLICY)
    })

    const result = await h.handlers.get('conversation:create')?.(
      {},
      { title: 'Blocked', modelId: 'gpt-blocked', modelProvider: 'openai' },
    )

    expect(h.modelResolve).toHaveBeenCalledWith('gpt-blocked', 'openai')
    expect(h.conversationCreate).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: { code: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY } })
  })

  it('xác thực catalog Plus trước khi tạo hội thoại ChatGPT', async () => {
    const h = registerHarness()

    const result = await h.handlers.get('conversation:create')?.(
      {},
      { title: 'Chat Plus', modelId: 'gpt-5.6-sol', modelProvider: 'chatgpt' },
    )

    expect(h.chatGptResolveModel).toHaveBeenCalledWith('gpt-5.6-sol')
    expect(h.modelResolve).not.toHaveBeenCalled()
    expect(h.conversationCreate).toHaveBeenCalledWith('profile-test', 'Chat Plus', {
      modelId: 'gpt-5.6-sol',
      provider: 'chatgpt',
    })
    expect(result).toMatchObject({
      data: ['profile-test', 'Chat Plus', { modelId: 'gpt-5.6-sol', provider: 'chatgpt' }],
    })
  })

  it('chặn tạo hội thoại Plus khi policy tắt provider ngoài', async () => {
    const h = registerHarness(() => null, false)
    h.chatGptResolveModel.mockRejectedValue(new NexaError(ERROR_CODES.PROVIDER_DISABLED_BY_POLICY))

    const result = await h.handlers.get('conversation:create')?.(
      {},
      { title: 'Blocked Plus', modelId: 'gpt-5.6-sol', modelProvider: 'chatgpt' },
    )

    expect(h.conversationCreate).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: { code: ERROR_CODES.PROVIDER_DISABLED_BY_POLICY } })
  })

  it('agent:list chỉ hỏi theo profile hiện tại', async () => {
    const h = registerHarness()
    const agent = makeAgent()
    h.agentList.mockReturnValueOnce([agent])

    const result = await h.handlers.get('agent:list')?.({}, { includeArchived: true })

    expect(h.agentList).toHaveBeenCalledWith('profile-test', { includeArchived: true })
    expect(result).toMatchObject({ data: [agent] })
  })

  it('agent:create luôn bind profile hiện tại, từ chối profileId do renderer gửi', async () => {
    const h = registerHarness()
    const sent = await h.handlers.get('agent:create')?.(
      {},
      { name: 'BA', profileId: 'profile-khac' },
    )
    expect(sent).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.agentCreate).not.toHaveBeenCalled()

    await h.handlers.get('agent:create')?.({}, { name: 'BA' })
    expect(h.agentCreate).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: 'profile-test', name: 'BA', toolCeiling: 'all' }),
    )
  })

  it('agent:update/archive/restore/delete từ chối agent của profile khác', async () => {
    const h = registerHarness()
    h.agentGet.mockReturnValue(makeAgent({ profileId: 'profile-khac' }))

    for (const [channel, payload] of [
      ['agent:update', { id: AGENT_ID, name: 'Mới' }],
      ['agent:archive', { id: AGENT_ID }],
      ['agent:restore', { id: AGENT_ID }],
      ['agent:delete', { id: AGENT_ID }],
    ] as const) {
      const result = await h.handlers.get(channel)?.({}, payload)
      expect(result, channel).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    }
    expect(h.agentUpdate).not.toHaveBeenCalled()
    expect(h.agentArchive).not.toHaveBeenCalled()
    expect(h.agentRestore).not.toHaveBeenCalled()
    expect(h.agentDelete).not.toHaveBeenCalled()
  })

  it('agent:update chuyển patch sạch (không có id) cho repository', async () => {
    const h = registerHarness()
    h.agentGet.mockReturnValue(makeAgent())

    await h.handlers.get('agent:update')?.({}, { id: AGENT_ID, name: 'Tên mới' })

    expect(h.agentUpdate).toHaveBeenCalledWith(AGENT_ID, { name: 'Tên mới' })
  })

  it('conversation:setAgent từ chối hội thoại không thuộc profile', async () => {
    const h = registerHarness()
    h.conversationIsOwnedBy.mockReturnValueOnce(false)

    const result = await h.handlers.get('conversation:setAgent')?.(
      {},
      { conversationId: CONVERSATION_ID, agentId: AGENT_ID },
    )

    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.conversationSetAgent).not.toHaveBeenCalled()
  })

  it('conversation:setAgent từ chối khi lượt chat của hội thoại còn chạy', async () => {
    const h = registerHarness()
    h.isConversationActive.mockReturnValueOnce(true)

    const result = await h.handlers.get('conversation:setAgent')?.(
      {},
      { conversationId: CONVERSATION_ID, agentId: AGENT_ID },
    )

    expect(result).toMatchObject({ error: { code: ERROR_CODES.OPERATION_ALREADY_RUNNING } })
    expect(h.conversationSetAgent).not.toHaveBeenCalled()
  })

  it('conversation:setAgent từ chối agent của profile khác', async () => {
    const h = registerHarness()
    h.agentGet.mockReturnValue(makeAgent({ profileId: 'profile-khac' }))

    const result = await h.handlers.get('conversation:setAgent')?.(
      {},
      { conversationId: CONVERSATION_ID, agentId: AGENT_ID },
    )

    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.conversationSetAgent).not.toHaveBeenCalled()
  })

  it('conversation:setAgent bỏ agent bằng null mà không đụng tới model', async () => {
    const h = registerHarness()

    const result = await h.handlers.get('conversation:setAgent')?.(
      {},
      { conversationId: CONVERSATION_ID, agentId: null },
    )

    expect(result).toMatchObject({ data: { ok: true } })
    expect(h.conversationSetAgent).toHaveBeenCalledWith(CONVERSATION_ID, null)
    expect(h.conversationSetModel).not.toHaveBeenCalled()
  })

  it('không cho gắn agent đã archive vào hội thoại chưa dùng nó', async () => {
    const h = registerHarness()
    h.agentGet.mockReturnValue(makeAgent({ archived: true }))

    const result = await h.handlers.get('conversation:setAgent')?.(
      {},
      { conversationId: CONVERSATION_ID, agentId: AGENT_ID },
    )

    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.conversationSetAgent).not.toHaveBeenCalled()
  })

  it('hội thoại đã gắn agent trước khi archive vẫn gắn lại được', async () => {
    const h = registerHarness()
    h.agentGet.mockReturnValue(makeAgent({ archived: true }))
    h.conversationGet.mockReturnValue({ id: CONVERSATION_ID, agentId: AGENT_ID })

    const result = await h.handlers.get('conversation:setAgent')?.(
      {},
      { conversationId: CONVERSATION_ID, agentId: AGENT_ID },
    )

    expect(result).toMatchObject({ data: { ok: true } })
    expect(h.conversationSetAgent).toHaveBeenCalledWith(CONVERSATION_ID, AGENT_ID)
  })

  it('gắn agent có model còn khả dụng thì đổi model của hội thoại', async () => {
    const h = registerHarness()
    h.agentGet.mockReturnValue(makeAgent({ modelId: 'gpt-x', modelProvider: 'litellm' }))

    await h.handlers.get('conversation:setAgent')?.(
      {},
      { conversationId: CONVERSATION_ID, agentId: AGENT_ID },
    )

    expect(h.conversationSetAgent).toHaveBeenCalledWith(CONVERSATION_ID, AGENT_ID)
    expect(h.conversationSetModel).toHaveBeenCalledWith(CONVERSATION_ID, {
      modelId: 'gpt-x',
      provider: 'litellm',
    })
  })

  it('model của agent đã bị xoá thì vẫn gắn được, giữ model hiện tại, không lỗi', async () => {
    const h = registerHarness()
    h.agentGet.mockReturnValue(makeAgent({ modelId: 'da-xoa', modelProvider: 'litellm' }))
    h.modelResolve.mockImplementationOnce(() => {
      throw new NexaError(ERROR_CODES.MODEL_NOT_CONFIGURED)
    })

    const result = await h.handlers.get('conversation:setAgent')?.(
      {},
      { conversationId: CONVERSATION_ID, agentId: AGENT_ID },
    )

    expect(result).toMatchObject({ data: { ok: true } })
    expect(h.conversationSetAgent).toHaveBeenCalledWith(CONVERSATION_ID, AGENT_ID)
    expect(h.conversationSetModel).not.toHaveBeenCalled()
  })

  it('agent dùng ChatGPT khi policy tắt provider ngoài thì không đổi model', async () => {
    const h = registerHarness(() => null, false)
    h.chatGptResolveModel.mockRejectedValue(new NexaError(ERROR_CODES.PROVIDER_DISABLED_BY_POLICY))
    h.agentGet.mockReturnValue(makeAgent({ modelId: 'gpt-5.6-sol', modelProvider: 'chatgpt' }))

    const result = await h.handlers.get('conversation:setAgent')?.(
      {},
      { conversationId: CONVERSATION_ID, agentId: AGENT_ID },
    )

    expect(result).toMatchObject({ data: { ok: true } })
    expect(h.conversationSetModel).not.toHaveBeenCalled()
  })

  it('liệt kê memory theo profile hiện tại', async () => {
    const h = registerHarness()
    const fact = makeMemoryFact()
    h.memoryList.mockReturnValueOnce([fact])

    const result = await h.handlers.get('memory:list')?.({}, { includeArchived: true })

    expect(h.memoryList).toHaveBeenCalledWith('profile-test', { includeArchived: true })
    expect(result).toMatchObject({ data: [fact] })
  })

  it('tạo memory luôn bind vào profile hiện tại', async () => {
    const h = registerHarness()
    const created = makeMemoryFact({
      scope: 'conversation',
      sourceConversationId: '00000000-0000-4000-8000-000000000222',
    })
    h.memoryCreate.mockReturnValueOnce(created)

    const result = await h.handlers.get('memory:create')?.(
      {},
      {
        content: 'Need dark coffee',
        kind: 'preference',
        scope: 'conversation',
        sharingPolicy: 'allow_external',
        sourceConversationId: '00000000-0000-4000-8000-000000000222',
        lastConfirmedAt: '2026-08-26T12:00:00.000Z',
        expiresAt: '2026-08-27T00:00:00.000Z',
      },
    )

    expect(h.memoryCreate).toHaveBeenCalledWith({
      profileId: 'profile-test',
      content: 'Need dark coffee',
      kind: 'preference',
      scope: 'conversation',
      sharingPolicy: 'allow_external',
      sourceConversationId: '00000000-0000-4000-8000-000000000222',
      lastConfirmedAt: '2026-08-26T12:00:00.000Z',
      expiresAt: '2026-08-27T00:00:00.000Z',
    })
    expect(result).toMatchObject({ data: created })
    expect(h.activityRecord).toHaveBeenCalledWith({
      profileId: 'profile-test',
      type: 'memory_mutation',
      action: 'created',
      status: 'success',
      subjectType: 'memory',
      subjectId: created.id,
    })
    expect(JSON.stringify(h.activityRecord.mock.calls)).not.toContain('Need dark coffee')
    expect(h.sink.asText()).not.toContain('Need dark coffee')
  })

  it('từ chối update memory không thuộc profile hiện tại', async () => {
    const h = registerHarness()
    h.memoryGet.mockReturnValueOnce(makeMemoryFact({ profileId: 'profile-other' }))

    const result = await h.handlers.get('memory:update')?.(
      {},
      {
        id: '00000000-0000-4000-8000-000000000111',
        content: 'should fail',
      },
    )

    expect(h.memoryUpdate).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.sink.asText()).not.toContain('should fail')
  })

  it('update memory sau khi xác thực ownership hiện tại', async () => {
    const h = registerHarness()
    const fact = makeMemoryFact()
    const updated = makeMemoryFact({
      content: 'Updated memory',
      expiresAt: '2026-08-28T00:00:00.000Z',
    })
    h.memoryGet.mockReturnValueOnce(fact)
    h.memoryUpdate.mockReturnValueOnce(updated)

    const result = await h.handlers.get('memory:update')?.(
      {},
      {
        id: fact.id,
        content: 'Updated memory',
        lastConfirmedAt: '2026-08-27T09:00:00.000Z',
        expiresAt: '2026-08-28T00:00:00.000Z',
      },
    )

    expect(h.memoryGet).toHaveBeenCalledWith(fact.id)
    expect(h.memoryUpdate).toHaveBeenCalledWith(fact.id, {
      content: 'Updated memory',
      kind: undefined,
      scope: undefined,
      sharingPolicy: undefined,
      sourceConversationId: undefined,
      lastConfirmedAt: '2026-08-27T09:00:00.000Z',
      expiresAt: '2026-08-28T00:00:00.000Z',
    })
    expect(result).toMatchObject({ data: updated })
  })

  it('archive, restore và delete memory chỉ chạy sau khi xác thực ownership hiện tại', async () => {
    const h = registerHarness()
    const fact = makeMemoryFact()
    h.memoryGet.mockReturnValueOnce(fact).mockReturnValueOnce(fact).mockReturnValueOnce(fact)

    const archiveResult = await h.handlers.get('memory:archive')?.({}, { id: fact.id })
    const restoreResult = await h.handlers.get('memory:restore')?.({}, { id: fact.id })
    const deleteResult = await h.handlers.get('memory:delete')?.({}, { id: fact.id })

    expect(h.memoryArchive).toHaveBeenCalledWith(fact.id)
    expect(h.memoryRestore).toHaveBeenCalledWith(fact.id)
    expect(h.memoryDelete).toHaveBeenCalledWith(fact.id)
    expect(archiveResult).toMatchObject({ data: { ok: true } })
    expect(restoreResult).toMatchObject({ data: { ok: true } })
    expect(deleteResult).toMatchObject({ data: { ok: true } })
  })

  it('liệt kê và tạo commitment bằng profile hiện tại', async () => {
    const h = registerHarness()
    const commitment = makeCommitment()
    h.commitmentList.mockReturnValueOnce([commitment])
    h.commitmentCreate.mockReturnValueOnce(commitment)

    const listResult = await h.handlers.get('commitment:list')?.({}, { includeCompleted: true })
    const createResult = await h.handlers.get('commitment:create')?.(
      {},
      {
        title: 'Ship the pilot',
        nextAction: 'Review the UAT list',
        status: 'active',
        dueAt: null,
        checkInAt: null,
        sourceConversationId: null,
      },
    )

    expect(h.commitmentList).toHaveBeenCalledWith('profile-test', { includeCompleted: true })
    expect(h.commitmentCreate).toHaveBeenCalledWith({
      profileId: 'profile-test',
      title: 'Ship the pilot',
      nextAction: 'Review the UAT list',
      status: 'active',
      dueAt: null,
      checkInAt: null,
      sourceConversationId: null,
      caseId: null,
    })
    expect(listResult).toMatchObject({ data: [commitment] })
    expect(createResult).toMatchObject({ data: commitment })
    expect(h.activityRecord).toHaveBeenCalledWith({
      profileId: 'profile-test',
      type: 'commitment_mutation',
      action: 'created',
      status: 'success',
      subjectType: 'commitment',
      subjectId: commitment.id,
    })
    expect(h.checkInsReconcile).toHaveBeenCalledOnce()
    expect(JSON.stringify(h.activityRecord.mock.calls)).not.toContain('Ship the pilot')
    expect(h.sink.asText()).not.toContain('Ship the pilot')
  })

  it('chỉ update và delete commitment sau ownership gate', async () => {
    const h = registerHarness()
    const own = makeCommitment()
    h.commitmentGet
      .mockReturnValueOnce(makeCommitment({ profileId: 'profile-other' }))
      .mockReturnValueOnce(own)
      .mockReturnValueOnce(own)

    const rejected = await h.handlers.get('commitment:update')?.(
      {},
      { id: own.id, status: 'completed' },
    )
    const updated = await h.handlers.get('commitment:update')?.(
      {},
      { id: own.id, status: 'completed' },
    )
    const deleted = await h.handlers.get('commitment:delete')?.({}, { id: own.id })

    expect(rejected).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.commitmentUpdate).toHaveBeenCalledTimes(1)
    expect(h.commitmentUpdate).toHaveBeenCalledWith(own.id, {
      title: undefined,
      nextAction: undefined,
      status: 'completed',
      dueAt: undefined,
      checkInAt: undefined,
      sourceConversationId: undefined,
    })
    expect(updated).toMatchObject({ data: { status: 'completed' } })
    expect(h.commitmentDelete).toHaveBeenCalledWith(own.id)
    expect(deleted).toMatchObject({ data: { ok: true } })
  })

  it('check-in list/toggle chi dung profile service va scheduler main-owned', async () => {
    const h = registerHarness()
    const enabledResult = { enabled: true, suggestions: [] }
    h.checkInsList
      .mockReturnValueOnce({ enabled: false, suggestions: [] })
      .mockReturnValueOnce(enabledResult)

    const initial = await h.handlers.get('checkin:list')?.({}, {})
    const toggled = await h.handlers.get('checkin:setEnabled')?.({}, { enabled: true })

    expect(initial).toMatchObject({ data: { enabled: false, suggestions: [] } })
    expect(h.settingsUpdate).toHaveBeenCalledWith({ proactiveCheckInsEnabled: true })
    expect(h.checkInsReconfigure).toHaveBeenCalledOnce()
    expect(toggled).toMatchObject({ data: enabledResult })
  })

  it('tu choi respond check-in khac profile truoc khi mutate', async () => {
    const h = registerHarness()
    const id = '00000000-0000-4000-8000-000000000444'
    h.checkInGet
      .mockReturnValueOnce({ id, profileId: 'profile-other' })
      .mockReturnValueOnce({ id, profileId: 'profile-test' })
    h.checkInsRespond.mockReturnValueOnce({ id, state: 'snoozed' })

    const rejected = await h.handlers.get('checkin:respond')?.({}, { id, action: 'dismissed' })
    const accepted = await h.handlers.get('checkin:respond')?.(
      {},
      { id, action: 'snoozed', snoozeMinutes: 60 },
    )

    expect(rejected).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.checkInsRespond).toHaveBeenCalledTimes(1)
    expect(h.checkInsRespond).toHaveBeenCalledWith(id, 'snoozed', 60)
    expect(accepted).toMatchObject({ data: { id, state: 'snoozed' } })
  })

  it('chi unmute sau ownership gate cua commitment', async () => {
    const h = registerHarness()
    const commitment = makeCommitment()
    h.commitmentGet
      .mockReturnValueOnce(makeCommitment({ profileId: 'profile-other' }))
      .mockReturnValueOnce(commitment)
    h.checkInsUnmute.mockReturnValueOnce({ id: 'check-in', state: 'pending' })

    const rejected = await h.handlers.get('checkin:unmute')?.({}, { commitmentId: commitment.id })
    const accepted = await h.handlers.get('checkin:unmute')?.({}, { commitmentId: commitment.id })

    expect(rejected).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(h.checkInsUnmute).toHaveBeenCalledOnce()
    expect(h.checkInsUnmute).toHaveBeenCalledWith(commitment.id)
    expect(accepted).toMatchObject({ data: { suggestion: { state: 'pending' } } })
  })

  it('activity list inject profile, giu filter va chi resolve nhan hien tai', async () => {
    const h = registerHarness()
    const commitment = makeCommitment()
    h.activityList.mockReturnValueOnce([
      {
        id: 'activity-1',
        type: 'commitment_mutation',
        action: 'updated',
        status: 'success',
        subjectType: 'commitment',
        subjectId: commitment.id,
        subjectLabel: null,
        requestId: null,
        operationId: null,
        createdAt: '2026-08-27T08:00:00.000Z',
      },
    ])
    h.commitmentGet.mockReturnValueOnce(commitment)

    const result = await h.handlers.get('activity:list')?.(
      {},
      { type: 'commitment_mutation', status: 'success', limit: 20, offset: 0 },
    )

    expect(h.activityList).toHaveBeenCalledWith('profile-test', {
      type: 'commitment_mutation',
      status: 'success',
      limit: 20,
      offset: 0,
    })
    expect(result).toMatchObject({
      data: [{ id: 'activity-1', subjectLabel: 'Ship the pilot' }],
    })
    expect(JSON.stringify(h.activityList.mock.calls)).not.toContain('Ship the pilot')
  })

  it('purge dữ liệu chỉ xoá profile hiện tại và dựa vào cascade trong store', async () => {
    const h = registerHarness()

    const result = await h.handlers.get('data:purge')?.(
      {},
      { confirmPhrase: 'XOA TOAN BO DU LIEU', alsoDeleteCredentials: true },
    )

    expect(h.purgeProfile).toHaveBeenCalledWith('profile-test')
    expect(h.searchClear).toHaveBeenCalledOnce()
    expect(h.purgeAllSecrets).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ data: { purged: true } })
  })

  /**
   * Phản biện trục 3, S1: từ bản sửa F1, Codex sống trong `userData/codex-home` — `auth.json` giữ
   * token ChatGPT, `logs_*.sqlite` giữ nguyên văn prompt. Purge phải dọn cả thư mục đó.
   */
  it.each([true, false])(
    'purge dọn cả dữ liệu Codex; xoá luôn credential = %s',
    async (alsoDeleteCredentials) => {
      const h = registerHarness()

      await h.handlers.get('data:purge')?.(
        {},
        { confirmPhrase: 'XOA TOAN BO DU LIEU', alsoDeleteCredentials },
      )

      expect(h.chatGptPurgeLocalData).toHaveBeenCalledWith(alsoDeleteCredentials)
    },
  )
})

describe('IPC — cam kết gắn hồ sơ (connect-today-commitments-and-cases)', () => {
  const OTHER_CASE_ID = '00000000-0000-4000-8000-0000000000c2'

  function withBa(h: ReturnType<typeof registerHarness>, baWorkbench: boolean): void {
    Object.assign(h.services, {
      settings: { get: () => ({ proactiveCheckInsEnabled: false, features: { baWorkbench } }) },
    })
  }

  it('tạo cam kết từ hồ sơ cùng profile và trả caseId', async () => {
    const h = registerHarness()
    h.commitmentCreate.mockImplementationOnce((input: Record<string, unknown>) =>
      makeCommitment({ caseId: input['caseId'] as string, dataScope: 'internal_only' }),
    )

    const result = await h.handlers.get('commitment:create')?.(
      {},
      { title: 'Bổ sung sao kê', caseId: BANK_CASE_ID },
    )

    expect(h.commitmentCreate).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: 'profile-test', caseId: BANK_CASE_ID }),
    )
    expect(result).toMatchObject({ data: { caseId: BANK_CASE_ID, dataScope: 'internal_only' } })
  })

  it('từ chối hồ sơ khác profile mà không ghi và không lộ dữ liệu hồ sơ', async () => {
    const h = registerHarness()
    const own = makeCommitment()
    h.commitmentGet.mockReturnValue(own)
    Object.assign(h.services, {
      bankChecklists: {
        get: vi.fn(() => ({ id: OTHER_CASE_ID, profileId: 'profile-other', title: 'Bí mật' })),
      },
    })

    const created = await h.handlers.get('commitment:create')?.(
      {},
      { title: 'X', caseId: OTHER_CASE_ID },
    )
    const updated = await h.handlers.get('commitment:update')?.(
      {},
      { id: own.id, title: 'Đổi', caseId: OTHER_CASE_ID },
    )

    expect(created).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(updated).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(JSON.stringify([created, updated])).not.toContain('Bí mật')
    expect(h.commitmentCreate).not.toHaveBeenCalled()
    expect(h.commitmentUpdate).not.toHaveBeenCalled()
  })

  it('gắn/chuyển/gỡ đi qua update với caseId và không tự đổi lifecycle', async () => {
    const h = registerHarness()
    const own = makeCommitment()
    h.commitmentGet.mockReturnValue(own)

    await h.handlers.get('commitment:update')?.({}, { id: own.id, caseId: BANK_CASE_ID })
    await h.handlers.get('commitment:update')?.({}, { id: own.id, caseId: null })

    expect(h.commitmentUpdate).toHaveBeenNthCalledWith(
      1,
      own.id,
      expect.objectContaining({ caseId: BANK_CASE_ID, status: undefined, dueAt: undefined }),
    )
    expect(h.commitmentUpdate).toHaveBeenNthCalledWith(
      2,
      own.id,
      expect.objectContaining({ caseId: null, status: undefined, checkInAt: undefined }),
    )
  })

  it('liệt kê theo hồ sơ sau khi kiểm hồ sơ thuộc profile', async () => {
    const h = registerHarness()

    await h.handlers.get('commitment:list')?.({}, { includeCompleted: true, caseId: BANK_CASE_ID })

    expect(h.commitmentList).toHaveBeenCalledWith('profile-test', {
      includeCompleted: true,
      caseId: BANK_CASE_ID,
    })
  })

  it('cờ BA tắt: chặn truy vấn/mutation quan hệ nhưng vẫn quản lý cam kết thường', async () => {
    const h = registerHarness()
    withBa(h, false)
    const own = makeCommitment()
    h.commitmentGet.mockReturnValue(own)
    h.commitmentList.mockReturnValue([
      makeCommitment({ caseId: BANK_CASE_ID, dataScope: 'internal_only' }),
    ])

    const byCase = await h.handlers.get('commitment:list')?.({}, { caseId: BANK_CASE_ID })
    const link = await h.handlers.get('commitment:update')?.(
      {},
      { id: own.id, caseId: BANK_CASE_ID },
    )
    const unlink = await h.handlers.get('commitment:update')?.({}, { id: own.id, caseId: null })
    const createLinked = await h.handlers.get('commitment:create')?.(
      {},
      { title: 'X', caseId: BANK_CASE_ID },
    )
    const plain = await h.handlers.get('commitment:list')?.({}, {})
    const complete = await h.handlers.get('commitment:update')?.(
      {},
      { id: own.id, status: 'completed' },
    )

    for (const blocked of [byCase, link, unlink, createLinked]) {
      expect(blocked).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    }
    // Liên kết vẫn nằm trong DB nhưng không ra renderer; nhãn nội bộ vẫn hiệu lực.
    expect(plain).toMatchObject({ data: [{ caseId: null, dataScope: 'internal_only' }] })
    expect(complete).toMatchObject({ data: { status: 'completed' } })
    expect(h.commitmentCreate).not.toHaveBeenCalled()
  })

  it('bật lại cờ BA thì liên kết còn trong DB được trả lại', async () => {
    const h = registerHarness()
    h.commitmentList.mockReturnValue([makeCommitment({ caseId: BANK_CASE_ID })])

    withBa(h, false)
    const hidden = await h.handlers.get('commitment:list')?.({}, {})
    withBa(h, true)
    const shown = await h.handlers.get('commitment:list')?.({}, {})

    expect(hidden).toMatchObject({ data: [{ caseId: null }] })
    expect(shown).toMatchObject({ data: [{ caseId: BANK_CASE_ID }] })
  })

  it('purge profile dọn cache bản tin', async () => {
    const h = registerHarness()

    await h.handlers.get('data:purge')?.(
      {},
      { confirmPhrase: 'XOA TOAN BO DU LIEU', alsoDeleteCredentials: false },
    )

    expect(h.purgeProfile).toHaveBeenCalledWith('profile-test')
    expect(h.briefingInvalidate).toHaveBeenCalled()
  })
})

describe('IPC — sơ đồ kiến trúc (add-system-landscape-simulator)', () => {
  const LANDSCAPE = {
    nodes: [
      { id: 'a', name: 'Core T24', group: 'core', description: '', x: 0, y: 0 },
      { id: 'b', name: 'Napas', group: 'payment', description: '', x: 100, y: 0 },
    ],
    edges: [{ id: 'e', from: 'a', to: 'b', protocol: 'ISO 8583', description: '' }],
    flows: [],
  }

  function withLandscapes(h: ReturnType<typeof registerHarness>, baWorkbench = true) {
    const get = vi.fn(() => LANDSCAPE)
    const save = vi.fn()
    Object.assign(h.services, {
      baLandscapes: { get, save },
      settings: { get: () => ({ proactiveCheckInsEnabled: false, features: { baWorkbench } }) },
    })
    return { get, save }
  }

  it('đọc và lưu sơ đồ của profile hiện tại', async () => {
    const h = registerHarness()
    const repo = withLandscapes(h)

    const read = await h.handlers.get('ba:landscape:get')?.({}, {})
    const saved = await h.handlers.get('ba:landscape:save')?.({}, { landscape: LANDSCAPE })

    expect(repo.get).toHaveBeenCalledWith('profile-test')
    expect(read).toMatchObject({ data: LANDSCAPE })
    expect(repo.save).toHaveBeenCalledWith('profile-test', LANDSCAPE)
    expect(saved).toMatchObject({ data: LANDSCAPE })
  })

  it('từ chối sơ đồ có cạnh trỏ tới node không tồn tại và không ghi', async () => {
    const h = registerHarness()
    const repo = withLandscapes(h)
    const broken = {
      ...LANDSCAPE,
      edges: [{ id: 'x', from: 'a', to: 'khong-co', protocol: '', description: '' }],
    }

    const result = await h.handlers.get('ba:landscape:save')?.({}, { landscape: broken })

    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(repo.save).not.toHaveBeenCalled()
  })

  it('cờ BA tắt: không đọc, không ghi', async () => {
    const h = registerHarness()
    const repo = withLandscapes(h, false)

    const read = await h.handlers.get('ba:landscape:get')?.({}, {})
    const saved = await h.handlers.get('ba:landscape:save')?.({}, { landscape: LANDSCAPE })

    expect(read).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(saved).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(repo.get).not.toHaveBeenCalled()
    expect(repo.save).not.toHaveBeenCalled()
  })
})

describe('IPC — công việc tự động (add-startup-tasks)', () => {
  const TASK_ID = '00000000-0000-4000-8000-0000000000c1'

  function withStartupTasks(h: ReturnType<typeof registerHarness>) {
    const service = {
      list: vi.fn(() => []),
      save: vi.fn(() => ({ ok: true })),
      delete: vi.fn(),
      setEnabled: vi.fn(),
      runNow: vi.fn(async () => ({})),
      followUp: vi.fn(() => ({ conversationId: CONVERSATION_ID })),
    }
    Object.assign(h.services, { startupTasks: service })
    return service
  }

  it('chuyển input đã validate cho service', async () => {
    const h = registerHarness()
    const service = withStartupTasks(h)

    await h.handlers.get('startupTask:save')?.(
      {},
      {
        name: ' Tin AI ',
        feedUrls: ['https://a.example/rss'],
      },
    )
    await h.handlers.get('startupTask:runNow')?.({}, { id: TASK_ID })
    const followUp = await h.handlers.get('startupTask:followUp')?.({}, { id: TASK_ID })

    expect(service.save).toHaveBeenCalledWith({
      name: 'Tin AI',
      instructions: '',
      feedUrls: ['https://a.example/rss'],
      enabled: true,
    })
    expect(service.runNow).toHaveBeenCalledWith(TASK_ID)
    expect(followUp).toMatchObject({ data: { conversationId: CONVERSATION_ID } })
  })

  it('từ chối profileId do renderer gửi và không gọi service', async () => {
    const h = registerHarness()
    const service = withStartupTasks(h)

    const result = await h.handlers.get('startupTask:save')?.(
      {},
      {
        name: 'x',
        feedUrls: ['https://a.example/rss'],
        profileId: 'someone-else',
      },
    )

    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(service.save).not.toHaveBeenCalled()
  })
})

describe('IPC — Tự học (add-learning-space)', () => {
  const PATH_ID = '00000000-0000-4000-8000-0000000000d1'
  const TOKEN = '00000000-0000-4000-8000-0000000000d2'

  function withLearning(h: ReturnType<typeof registerHarness>, enabled = true) {
    const disabled = () => {
      throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
        safeDetail: 'learning space is disabled',
      })
    }
    const service = {
      list: vi.fn(() => (enabled ? [] : disabled())),
      get: vi.fn(() => (enabled ? {} : disabled())),
      addSource: vi.fn(async () => ({ ok: true })),
    }
    Object.assign(h.services, { learning: service })
    return service
  }

  it('cờ tắt ⇒ learning:list bị từ chối', async () => {
    const h = registerHarness()
    withLearning(h, false)
    const result = await h.handlers.get('learning:list')?.({}, {})
    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
  })

  it('cờ tắt ⇒ không trích xuất file nào', async () => {
    const h = registerHarness()
    withLearning(h, false)
    await h.handlers.get('learning:addSource')?.(
      {},
      { pathId: PATH_ID, kind: 'document', fileToken: TOKEN },
    )
    expect(h.documentsProcess).not.toHaveBeenCalled()
  })

  it('tài liệu từ file: lấy tên file làm nhãn và giải phóng token', async () => {
    const h = registerHarness()
    const service = withLearning(h)
    h.documentsProcess.mockResolvedValue([
      {
        fileName: 'quy-trinh.docx',
        kind: 'docx',
        sizeBytes: 10,
        sourcePathHash: 'a'.repeat(64),
        text: 'Bước 1',
        chunks: [],
        charCount: 6,
        estimatedTokens: 2,
        truncated: false,
      },
    ])
    await h.handlers.get('learning:addSource')?.(
      {},
      { pathId: PATH_ID, kind: 'document', fileToken: TOKEN },
    )
    expect(service.addSource).toHaveBeenCalledWith(PATH_ID, {
      kind: 'document',
      label: 'quy-trinh.docx',
      text: 'Bước 1',
    })
    expect(h.services.files.releaseAll).toHaveBeenCalledWith([TOKEN])
  })

  it('wiki: renderer chỉ gửi tham chiếu, không gửi nội dung', async () => {
    const h = registerHarness()
    const service = withLearning(h)
    const result = await h.handlers.get('learning:addSource')?.(
      {},
      { pathId: PATH_ID, kind: 'wiki_page', reference: '123', content: 'chen' },
    )
    expect(result).toMatchObject({ error: { code: ERROR_CODES.VALIDATION_FAILED } })
    expect(service.addSource).not.toHaveBeenCalled()
  })
})
