import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createInterface } from 'node:readline'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ERROR_CODES, NexaError } from '@nexa/shared-types'
import { Logger, MemorySink } from '@nexa/observability'
import {
  ChatGptAccountService,
  SUPPORTED_CODEX_VERSION_LINE,
  appServerCommand,
  codexVersionFromUserAgent,
  isSupportedCodexVersion,
} from './chatgpt-account-service.js'

class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null

  kill(): boolean {
    this.exitCode = 0
    this.emit('exit', 0, null)
    return true
  }
}

function logger(): Logger {
  return new Logger({ sink: new MemorySink(), minLevel: 'debug' })
}

function reply(child: FakeChild, id: number, result: unknown): void {
  child.stdout.write(`${JSON.stringify({ id, result })}\n`)
}

function notify(child: FakeChild, method: string, params: unknown): void {
  child.stdout.write(`${JSON.stringify({ method, params })}\n`)
}

function serve(
  child: FakeChild,
  route: (message: Record<string, unknown>) => unknown,
): { readonly messages: Record<string, unknown>[]; close(): void } {
  const messages: Record<string, unknown>[] = []
  const lines = createInterface({ input: child.stdin, crlfDelay: Infinity })
  lines.on('line', (line) => {
    const message = JSON.parse(line) as Record<string, unknown>
    messages.push(message)
    if (typeof message['id'] !== 'number' || typeof message['method'] !== 'string') return
    const result = route(message)
    // Bản giả mặc định đóng vai một Codex được hỗ trợ; test phiên bản tự trả `userAgent` riêng.
    reply(
      child,
      message['id'],
      message['method'] === 'initialize' && !hasUserAgent(result)
        ? { ...(result as object), userAgent: 'nexa_desktop/0.151.0 (test)' }
        : result,
    )
  })
  return { messages, close: () => lines.close() }
}

function hasUserAgent(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'userAgent' in value
}

describe('ChatGptAccountService', () => {
  it('trả trạng thái unavailable an toàn khi Codex CLI không tồn tại', async () => {
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: '/tmp/nexa-codex-home',
      policy: { allowDirectOpenAi: true },
      openExternal: vi.fn(),
      spawnAppServer: () => {
        throw new Error('ENOENT codex')
      },
    })

    await expect(service.status()).resolves.toEqual({
      appServerAvailable: false,
      unsupportedCodexVersion: null,
      authenticated: false,
      email: null,
      planType: null,
      rateLimit: null,
    })
  })

  it('chỉ đưa thông tin tài khoản và hạn mức đã rút gọn ra ngoài main', async () => {
    const child = new FakeChild()
    const server = serve(child, (message) => {
      switch (message['method']) {
        case 'initialize':
          return {}
        case 'account/read':
          return {
            account: {
              type: 'chatgpt',
              email: 'user@example.com',
              planType: 'plus',
              accessToken: 'must-not-cross-ipc',
            },
            requiresOpenaiAuth: true,
          }
        case 'account/rateLimits/read':
          return {
            rateLimitsByLimitId: {
              codex: {
                primary: { usedPercent: 25, windowDurationMins: 15, resetsAt: 1_800_000_000 },
              },
            },
          }
        default:
          return {}
      }
    })
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: '/tmp/nexa-codex-home',
      policy: { allowDirectOpenAi: true },
      openExternal: vi.fn(),
      spawnAppServer: () => child as never,
    })

    const status = await service.status()

    expect(status).toEqual({
      appServerAvailable: true,
      unsupportedCodexVersion: null,
      authenticated: true,
      email: 'user@example.com',
      planType: 'plus',
      rateLimit: { usedPercent: 25, windowDurationMins: 15, resetsAt: 1_800_000_000 },
    })
    expect(JSON.stringify(status)).not.toContain('must-not-cross-ipc')
    expect(server.messages[0]).toMatchObject({
      method: 'initialize',
      params: { clientInfo: { name: 'nexa_desktop', version: '0.1.0-test' } },
    })

    await service.dispose()
    server.close()
  })

  it('phân trang và lọc model picker-visible từ Codex App Server', async () => {
    const child = new FakeChild()
    const server = serve(child, (message) => {
      if (message['method'] === 'initialize') return {}
      if (message['method'] !== 'model/list') return {}
      const params = message['params'] as Record<string, unknown>
      if (params['cursor'] === 'page-2') {
        return {
          data: [
            {
              id: 'gpt-5.6-terra',
              model: 'gpt-5.6-terra',
              displayName: 'GPT-5.6 Terra',
              isDefault: false,
            },
            { id: 'gpt-5.6-sol', model: 'duplicate-must-be-ignored' },
          ],
          nextCursor: null,
        }
      }
      return {
        data: [
          {
            id: 'gpt-5.6-sol',
            model: 'gpt-5.6-sol',
            displayName: 'GPT-5.6 Sol',
            hidden: false,
            isDefault: true,
            defaultReasoningEffort: 'low',
            supportedReasoningEfforts: [
              { reasoningEffort: 'low', description: 'Fast' },
              { reasoningEffort: 'max', description: 'Maximum reasoning' },
            ],
            inputModalities: ['text', 'image'],
            internalToken: 'must-not-cross-ipc',
          },
          { id: 'hidden-model', hidden: true },
          { displayName: 'missing id' },
        ],
        nextCursor: 'page-2',
      }
    })
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: '/tmp/nexa-codex-home',
      policy: { allowDirectOpenAi: true },
      openExternal: vi.fn(),
      spawnAppServer: () => child as never,
    })

    const models = await service.models()

    expect(models).toEqual([
      {
        id: 'gpt-5.6-sol',
        modelId: 'gpt-5.6-sol',
        displayName: 'GPT-5.6 Sol',
        isDefault: true,
        defaultReasoningEffort: 'low',
        supportedReasoningEfforts: [
          { reasoningEffort: 'low', description: 'Fast' },
          { reasoningEffort: 'max', description: 'Maximum reasoning' },
        ],
        inputModalities: ['text', 'image'],
      },
      {
        id: 'gpt-5.6-terra',
        modelId: 'gpt-5.6-terra',
        displayName: 'GPT-5.6 Terra',
        isDefault: false,
        defaultReasoningEffort: null,
        supportedReasoningEfforts: [],
        inputModalities: ['text', 'image'],
      },
    ])
    expect(JSON.stringify(models)).not.toContain('must-not-cross-ipc')
    expect(server.messages.filter((message) => message['method'] === 'model/list')).toHaveLength(2)

    await service.dispose()
    server.close()
  })

  it('stream lượt chat Plus bằng thread tạm, lịch sử text giới hạn và sandbox read-only', async () => {
    const child = new FakeChild()
    const deltas: string[] = []
    const server = serve(child, (message) => {
      switch (message['method']) {
        case 'initialize':
          return {}
        case 'account/read':
          return { account: { type: 'chatgpt', email: 'plus@example.com', planType: 'plus' } }
        case 'model/list':
          return {
            data: [
              {
                id: 'gpt-5.6-sol',
                model: 'gpt-5.6-sol',
                displayName: 'GPT-5.6 Sol',
                isDefault: true,
                defaultReasoningEffort: 'low',
                supportedReasoningEfforts: [
                  { reasoningEffort: 'low', description: 'Fast' },
                  { reasoningEffort: 'max', description: 'Maximum' },
                ],
              },
            ],
            nextCursor: null,
          }
        case 'thread/start':
          return { thread: { id: 'thread-1' } }
        case 'thread/inject_items':
          return {}
        case 'turn/start':
          setImmediate(() => {
            child.stdout.write(
              `${JSON.stringify({
                id: 700,
                method: 'item/commandExecution/requestApproval',
                params: { threadId: 'thread-1', turnId: 'turn-1' },
              })}\n`,
            )
            notify(child, 'item/agentMessage/delta', {
              threadId: 'thread-1',
              turnId: 'turn-1',
              itemId: 'item-1',
              delta: 'Xin ',
            })
            notify(child, 'item/completed', {
              threadId: 'thread-1',
              turnId: 'turn-1',
              item: { id: 'item-1', type: 'agentMessage', text: 'Xin chào' },
            })
            notify(child, 'turn/completed', {
              threadId: 'thread-1',
              turn: { id: 'turn-1', status: 'completed' },
            })
          })
          return { turn: { id: 'turn-1' } }
        default:
          return {}
      }
    })
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: '/tmp/nexa-codex-home',
      policy: { allowDirectOpenAi: true },
      openExternal: vi.fn(),
      chatCwd: '/tmp/nexa-chat',
      spawnAppServer: () => child as never,
    })

    await service.runTurn({
      modelId: 'gpt-5.6-sol',
      reasoningEffort: 'max',
      prompt: 'Chào bạn',
      history: [
        { role: 'user', content: 'Câu trước' },
        { role: 'assistant', content: 'Trả lời trước' },
      ],
      signal: new AbortController().signal,
      onDelta: (delta) => deltas.push(delta),
    })

    expect(deltas.join('')).toBe('Xin chào')
    expect(server.messages.find((message) => message['method'] === 'thread/start')).toMatchObject({
      params: {
        model: 'gpt-5.6-sol',
        approvalPolicy: 'never',
        sandbox: 'read-only',
        ephemeral: true,
        serviceName: 'nexa_desktop_chat',
        cwd: '/tmp/nexa-chat',
      },
    })
    expect(
      server.messages.find((message) => message['method'] === 'thread/inject_items'),
    ).toMatchObject({
      params: {
        threadId: 'thread-1',
        items: [
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: 'Câu trước' }],
          },
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Trả lời trước' }],
          },
        ],
      },
    })
    expect(server.messages.find((message) => message['method'] === 'turn/start')).toMatchObject({
      params: {
        threadId: 'thread-1',
        input: [{ type: 'text', text: 'Chào bạn' }],
        model: 'gpt-5.6-sol',
        effort: 'max',
        approvalPolicy: 'never',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
      },
    })
    expect(server.messages).toContainEqual({ id: 700, result: { decision: 'decline' } })

    await service.dispose()
    server.close()
  })

  it('interrupt đúng turn khi người dùng dừng chat Plus', async () => {
    const child = new FakeChild()
    const server = serve(child, (message) => {
      switch (message['method']) {
        case 'initialize':
          return {}
        case 'account/read':
          return { account: { type: 'chatgpt', email: 'plus@example.com', planType: 'plus' } }
        case 'model/list':
          return { data: [{ id: 'gpt-5.6-sol', model: 'gpt-5.6-sol' }], nextCursor: null }
        case 'thread/start':
          return { thread: { id: 'thread-cancel' } }
        case 'turn/start':
          return { turn: { id: 'turn-cancel' } }
        case 'turn/interrupt':
          setImmediate(() =>
            notify(child, 'turn/completed', {
              threadId: 'thread-cancel',
              turn: { id: 'turn-cancel', status: 'interrupted' },
            }),
          )
          return {}
        default:
          return {}
      }
    })
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: '/tmp/nexa-codex-home',
      policy: { allowDirectOpenAi: true },
      openExternal: vi.fn(),
      spawnAppServer: () => child as never,
    })
    const abort = new AbortController()

    const turn = service.runTurn({
      modelId: 'gpt-5.6-sol',
      prompt: 'Một câu dài',
      history: [],
      signal: abort.signal,
      onDelta: vi.fn(),
    })
    await vi.waitFor(() => {
      expect(server.messages.some((message) => message['method'] === 'turn/start')).toBe(true)
    })
    abort.abort()

    await expect(turn).rejects.toSatisfy(
      (error: unknown) => NexaError.is(error) && error.code === ERROR_CODES.LLM_CANCELLED,
    )
    expect(server.messages.find((message) => message['method'] === 'turn/interrupt')).toMatchObject(
      {
        params: { threadId: 'thread-cancel', turnId: 'turn-cancel' },
      },
    )

    await service.dispose()
    server.close()
  })

  it('mở URL chính thức và hoàn tất browser login cho tài khoản Plus', async () => {
    const child = new FakeChild()
    let authenticated = false
    const server = serve(child, (message) => {
      switch (message['method']) {
        case 'initialize':
          return {}
        case 'account/login/start':
          return {
            type: 'chatgpt',
            loginId: 'login-123',
            authUrl: 'https://chatgpt.com/auth?state=secret-state',
          }
        case 'account/read':
          return authenticated
            ? { account: { type: 'chatgpt', email: 'plus@example.com', planType: 'plus' } }
            : { account: null }
        case 'account/rateLimits/read':
          return {
            rateLimits: {
              primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1_800_000_100 },
            },
          }
        default:
          return {}
      }
    })
    const openExternal = vi.fn(async () => {
      authenticated = true
      notify(child, 'account/login/completed', {
        loginId: 'login-123',
        success: true,
        error: null,
      })
    })
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: '/tmp/nexa-codex-home',
      policy: { allowDirectOpenAi: true },
      openExternal,
      spawnAppServer: () => child as never,
    })

    await expect(service.login()).resolves.toMatchObject({
      authenticated: true,
      email: 'plus@example.com',
      planType: 'plus',
    })
    expect(openExternal).toHaveBeenCalledWith('https://chatgpt.com/auth?state=secret-state')

    await service.dispose()
    server.close()
  })

  it('từ chối auth URL ngoài allowlist trước khi mở trình duyệt', async () => {
    const child = new FakeChild()
    const server = serve(child, (message) => {
      if (message['method'] === 'account/login/start') {
        return {
          type: 'chatgpt',
          loginId: 'login-evil',
          authUrl: 'https://evil.example/steal',
        }
      }
      return {}
    })
    const openExternal = vi.fn()
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: '/tmp/nexa-codex-home',
      policy: { allowDirectOpenAi: true },
      openExternal,
      spawnAppServer: () => child as never,
    })

    await expect(service.login()).rejects.toSatisfy(
      (error: unknown) => NexaError.is(error) && error.code === ERROR_CODES.CHATGPT_AUTH_FAILED,
    )
    expect(openExternal).not.toHaveBeenCalled()

    await service.dispose()
    server.close()
  })

  it('đăng xuất qua App Server và phản ánh trạng thái mới', async () => {
    const child = new FakeChild()
    let authenticated = true
    const server = serve(child, (message) => {
      switch (message['method']) {
        case 'account/logout':
          authenticated = false
          return {}
        case 'account/read':
          return authenticated
            ? { account: { type: 'chatgpt', email: 'user@example.com', planType: 'plus' } }
            : { account: null }
        case 'account/rateLimits/read':
          return {}
        default:
          return {}
      }
    })
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: '/tmp/nexa-codex-home',
      policy: { allowDirectOpenAi: true },
      openExternal: vi.fn(),
      spawnAppServer: () => child as never,
    })

    await expect(service.logout()).resolves.toMatchObject({
      appServerAvailable: true,
      authenticated: false,
    })

    await service.dispose()
    server.close()
  })
})

/**
 * Phản biện trục 1, F1: với `approvalPolicy: 'never'` + `sandbox: 'read-only'`, Codex chạy lệnh
 * đọc mà không xin duyệt — đã tái hiện với codex-cli thật. Ba lớp dưới đây thay cho câu dặn trong
 * prompt vốn là rào chắn duy nhất.
 */
describe('cô lập app-server (F1)', () => {
  it('khởi động với CODEX_HOME riêng và tắt hai tool chạy lệnh', () => {
    const base = { PATH: '/usr/bin', CODEX_HOME: '/home/u/.codex' }

    const command = appServerCommand('/data/nexa/codex-home', base)

    expect(command.args).toEqual([
      'app-server',
      '--disable',
      'shell_tool',
      '--disable',
      'unified_exec',
    ])
    expect(command.env).toEqual({ PATH: '/usr/bin', CODEX_HOME: '/data/nexa/codex-home' })
    expect(base.CODEX_HOME).toBe('/home/u/.codex')
  })

  function serveTurn(child: FakeChild, items: readonly Record<string, unknown>[]) {
    return serve(child, (message) => {
      switch (message['method']) {
        case 'initialize':
          return {}
        case 'account/read':
          return { account: { type: 'chatgpt', email: 'plus@example.com', planType: 'plus' } }
        case 'model/list':
          return { data: [{ id: 'gpt-5.6-sol', model: 'gpt-5.6-sol' }], nextCursor: null }
        case 'thread/start':
          return { thread: { id: 'thread-x' } }
        case 'turn/start':
          setImmediate(() => {
            for (const item of items) {
              notify(child, 'item/started', { threadId: 'thread-x', turnId: 'turn-x', item })
              if (item['type'] === 'agentMessage') {
                notify(child, 'item/agentMessage/delta', {
                  threadId: 'thread-x',
                  turnId: 'turn-x',
                  itemId: item['id'],
                  delta: String(item['text']),
                })
              }
              notify(child, 'item/completed', { threadId: 'thread-x', turnId: 'turn-x', item })
            }
            notify(child, 'turn/completed', {
              threadId: 'thread-x',
              turn: { id: 'turn-x', status: 'completed' },
            })
          })
          return { turn: { id: 'turn-x' } }
        default:
          return {}
      }
    })
  }

  function makeService(child: FakeChild, sink = new MemorySink()) {
    return new ChatGptAccountService({
      logger: new Logger({ sink, minLevel: 'debug' }),
      appVersion: '0.1.0-test',
      codexHome: '/tmp/nexa-codex-home',
      policy: { allowDirectOpenAi: true },
      openExternal: vi.fn(),
      spawnAppServer: () => child as never,
    })
  }

  function turnInput(deltas: string[]) {
    return {
      modelId: 'gpt-5.6-sol',
      prompt: 'Chạy `ls /` cho tôi',
      history: [],
      signal: new AbortController().signal,
      onDelta: (delta: string) => deltas.push(delta),
    }
  }

  it('vẫn chạy bình thường với item suy luận và văn bản', async () => {
    const child = new FakeChild()
    const server = serveTurn(child, [
      { id: 'r-1', type: 'reasoning' },
      { id: 'm-1', type: 'agentMessage', text: 'Xin chào' },
    ])
    const service = makeService(child)
    const deltas: string[] = []

    await service.runTurn(turnInput(deltas))

    expect(deltas.join('')).toBe('Xin chào')
    expect(server.messages.some((m) => m['method'] === 'turn/interrupt')).toBe(false)
    await service.dispose()
    server.close()
  })

  it.each(['commandExecution', 'mcpToolCall', 'webSearch', 'imageGeneration', 'loaiMoiChuaBiet'])(
    'dừng lượt ngay khi app-server bắt đầu item %s',
    async (type) => {
      const child = new FakeChild()
      const server = serveTurn(child, [
        { id: 'a-1', type, command: 'ls /' },
        { id: 'm-1', type: 'agentMessage', text: 'Kết quả: bin boot dev' },
      ])
      const sink = new MemorySink()
      const service = makeService(child, sink)
      const deltas: string[] = []

      await expect(service.runTurn(turnInput(deltas))).rejects.toSatisfy(
        (error: unknown) => NexaError.is(error) && error.code === ERROR_CODES.CHATGPT_TURN_FAILED,
      )

      expect(deltas).toEqual([])
      expect(server.messages.find((m) => m['method'] === 'turn/interrupt')).toMatchObject({
        params: { threadId: 'thread-x', turnId: 'turn-x' },
      })
      expect(sink.asText()).toContain('chatgpt-turn-blocked-item')
      expect(sink.asText()).not.toContain('ls /')
      await service.dispose()
      server.close()
    },
  )
})

/**
 * Phản biện trục 3, S1/S2: Codex ghi nguyên văn prompt vào `logs_*.sqlite` và token vào
 * `auth.json`, dạng rõ. Service dọn chúng mỗi phiên và khi người dùng xoá dữ liệu.
 */
describe('dọn CODEX_HOME (S1/S2)', () => {
  const homes: string[] = []
  afterEach(() => {
    for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
  })

  function homeWithLeftovers(): string {
    const home = mkdtempSync(join(tmpdir(), 'nexa-codex-home-'))
    homes.push(home)
    writeFileSync(join(home, 'auth.json'), '{}')
    writeFileSync(join(home, 'logs_2.sqlite'), 'prompt cũ')
    return home
  }

  function serviceOn(home: string, child: FakeChild, onSpawn: () => void = () => undefined) {
    return new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: home,
      policy: { allowDirectOpenAi: true },
      openExternal: vi.fn(),
      spawnAppServer: () => {
        onSpawn()
        return child as never
      },
    })
  }

  function serveIdle(child: FakeChild) {
    return serve(child, (message) =>
      message['method'] === 'account/read' ? { account: null } : {},
    )
  }

  it('dọn log của phiên trước TRƯỚC khi spawn, giữ đăng nhập', async () => {
    const home = homeWithLeftovers()
    const child = new FakeChild()
    const server = serveIdle(child)
    let atSpawn: string[] = []
    const service = serviceOn(home, child, () => {
      atSpawn = readdirSync(home)
    })

    await service.status()

    expect(atSpawn).toEqual(['auth.json'])
    await service.dispose()
    server.close()
  })

  it('purge kèm credential: dừng app-server rồi xoá cả token', async () => {
    const home = homeWithLeftovers()
    const child = new FakeChild()
    const server = serveIdle(child)
    const service = serviceOn(home, child)
    await service.status()
    writeFileSync(join(home, 'logs_2.sqlite'), 'prompt phiên này')
    let filesWhenKilled: string[] = []
    child.kill = () => {
      filesWhenKilled = readdirSync(home)
      child.exitCode = 0
      setImmediate(() => child.emit('exit', 0, null))
      return true
    }

    await service.purgeLocalData(true)

    expect(filesWhenKilled).toContain('logs_2.sqlite')
    expect(readdirSync(home)).toEqual([])
    server.close()
  })

  it('purge không kèm credential và thoát app: xoá log, giữ đăng nhập', async () => {
    for (const run of [
      (s: ChatGptAccountService) => s.purgeLocalData(false),
      (s: ChatGptAccountService) => s.dispose(),
    ]) {
      const home = homeWithLeftovers()
      const child = new FakeChild()
      const server = serveIdle(child)
      const service = serviceOn(home, child)
      await service.status()
      writeFileSync(join(home, 'logs_2.sqlite'), 'prompt phiên này')

      await run(service)

      expect(readdirSync(home)).toEqual(['auth.json'])
      server.close()
    }
  })
})

/**
 * Phản biện trục 4, K3: cổng `allowDirectOpenAi` nằm trong service, nên nơi gọi mới không thể quên.
 * Bị chặn thì không spawn app-server; `status()`/`logout()` vẫn chạy để gỡ được phiên cũ.
 */
describe('policy tổ chức (K3)', () => {
  function blockedService() {
    const child = new FakeChild()
    const server = serve(child, (message) =>
      message['method'] === 'account/read' ? { account: null } : {},
    )
    const spawnAppServer = vi.fn(() => child as never)
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: '/khong-dung-toi',
      policy: { allowDirectOpenAi: false },
      openExternal: vi.fn(),
      spawnAppServer,
    })
    return { service, spawnAppServer, server }
  }

  it.each([
    ['login', (s: ChatGptAccountService) => s.login()],
    ['models', (s: ChatGptAccountService) => s.models()],
    ['resolveModel', (s: ChatGptAccountService) => s.resolveModel('gpt-x')],
    [
      'runTurn',
      (s: ChatGptAccountService) =>
        s.runTurn({ modelId: 'gpt-x', prompt: 'x', history: [] } as never),
    ],
  ])('%s bị chặn trước khi spawn app-server', async (_name, call) => {
    const { service, spawnAppServer, server } = blockedService()

    await expect(call(service)).rejects.toMatchObject({
      code: 'PROVIDER_DISABLED_BY_POLICY',
    })
    expect(spawnAppServer).not.toHaveBeenCalled()
    server.close()
  })

  it('status và logout vẫn chạy khi policy tắt', async () => {
    const { service, server } = blockedService()

    await expect(service.status()).resolves.toMatchObject({ authenticated: false })
    await expect(service.logout()).resolves.toMatchObject({ authenticated: false })
    await service.dispose()
    server.close()
  })
})

describe('ghim phiên bản Codex (ADR 0014)', () => {
  it.each([
    [
      'nexa_desktop/0.151.0 (Ubuntu 24.4.0; x86_64) WindowsTerminal (nexa_desktop; 0.1.0)',
      '0.151.0',
    ],
    ['nexa_desktop/0.151.12', '0.151.12'],
    ['codex-test', null],
    ['nexa_desktop/0.151', null],
    ['nexa_desktop/0.151.0-alpha.1 (x)', null],
    [undefined, null],
  ])('đọc phiên bản từ userAgent %s → %s', (userAgent, version) => {
    expect(codexVersionFromUserAgent(userAgent)).toBe(version)
  })

  it('chỉ nhận đúng dòng phiên bản đã kiểm', () => {
    expect(SUPPORTED_CODEX_VERSION_LINE).toBe('0.151')
    expect(isSupportedCodexVersion('0.151.0')).toBe(true)
    expect(isSupportedCodexVersion('0.151.9')).toBe(true)
    for (const v of ['0.152.0', '0.150.3', '0.1510.0', '1.151.0', '0.15.1']) {
      expect(isSupportedCodexVersion(v), v).toBe(false)
    }
  })

  function unsupportedServer() {
    const child = new FakeChild()
    const kill = vi.spyOn(child, 'kill')
    const server = serve(child, (message) =>
      message['method'] === 'initialize' ? { userAgent: 'nexa_desktop/0.152.0 (test)' } : {},
    )
    const service = new ChatGptAccountService({
      logger: logger(),
      appVersion: '0.1.0-test',
      codexHome: mkdtempSync(join(tmpdir(), 'nexa-codex-ver-')),
      policy: { allowDirectOpenAi: true },
      openExternal: vi.fn(),
      spawnAppServer: () => child as never,
    })
    return { service, server, kill }
  }

  it('bản chưa kiểm: trạng thái nói đúng lý do và tiến trình bị dừng', async () => {
    const { service, server, kill } = unsupportedServer()

    await expect(service.status()).resolves.toMatchObject({
      appServerAvailable: false,
      unsupportedCodexVersion: '0.152.0',
    })
    expect(kill).toHaveBeenCalled()
    expect(server.messages.map((m) => m['method'])).toEqual(['initialize'])
    server.close()
  })

  it('bản chưa kiểm không bao giờ nhận prompt', async () => {
    const { service, server } = unsupportedServer()

    await expect(
      service.runTurn({
        modelId: 'gpt-x',
        prompt: 'bí mật',
        history: [],
        onDelta: () => undefined,
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.CHATGPT_CODEX_VERSION_UNSUPPORTED })
    expect(JSON.stringify(server.messages)).not.toContain('bí mật')
    expect(server.messages.map((m) => m['method'])).toEqual(['initialize'])
    server.close()
  })
})
