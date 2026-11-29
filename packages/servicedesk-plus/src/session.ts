import {
  ERROR_CODES,
  NexaError,
  type ErrorCode,
  type FeatureFlags,
  type McpStatusEvent,
} from '@nexa/shared-types'
import type { Logger } from '@nexa/observability'
import { DirectToolSource } from '@nexa/work-mcp-servers'
import { SdpClient, type FetchLike } from './client.js'
import { resolveSdpTechnician, type SdpTechnician } from './identify.js'
import { buildSdpTools, createSdpExecutor } from './tools.js'

export interface SdpSessionOptions {
  readonly baseUrl: string
  /** Login name technician người dùng đã nhập ở Cài đặt. */
  readonly loginName: string
  readonly authToken: () => string
  readonly fetch: FetchLike
  readonly timeoutMs?: number
  readonly features: () => FeatureFlags
  readonly logger: Logger
  readonly onStatus?: (event: McpStatusEvent) => void
}

/**
 * Một kết nối ServiceDesk Plus đang sống: client, technician đã tra, và nguồn tool cho router.
 *
 * "Sẵn sàng" = đã tra được technician. Đó vừa là phép thử PAT, vừa là điều kiện để bộ lọc "giao
 * cho tôi" và dòng "hành động dưới tài khoản" trong preview nói đúng người. Cùng vòng đời
 * `start/stop` với các source MCP, nên `mcp-lifecycle` dựng lại nó y như Redmine khi người dùng
 * đổi kết nối.
 */
export class SdpSession {
  readonly client: SdpClient
  readonly source: DirectToolSource
  private technicianValue: SdpTechnician | undefined
  private lastErrorCode: ErrorCode | undefined = ERROR_CODES.SDP_CONFIG_REQUIRED
  private connecting: Promise<SdpTechnician> | null = null
  private readonly opts: SdpSessionOptions

  constructor(opts: SdpSessionOptions) {
    this.opts = opts
    this.client = new SdpClient({
      baseUrl: opts.baseUrl,
      authToken: opts.authToken,
      fetch: opts.fetch,
      ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    })
    this.source = new DirectToolSource({
      label: 'ServiceDesk Plus',
      registry: buildSdpTools(this.client.baseUrl),
      features: opts.features,
      isConnected: () => this.technicianValue !== undefined,
      unavailableCode: () => this.lastErrorCode,
      execute: createSdpExecutor({
        client: this.client,
        technicianId: () => this.technicianValue?.id,
      }),
      targetSystemUrl: (system) => (system === 'sdp' ? this.client.baseUrl : ''),
      actingAccount: (system) =>
        system === 'sdp' ? (this.technicianValue?.name ?? opts.loginName) : undefined,
      logger: opts.logger,
    })
  }

  get technician(): SdpTechnician | undefined {
    return this.technicianValue
  }

  get unavailableCode(): ErrorCode | undefined {
    return this.technicianValue === undefined ? this.lastErrorCode : undefined
  }

  get isLifecycleBusy(): boolean {
    return this.connecting !== null
  }

  /** Tra technician (phép thử PAT). Ném mã lỗi đã phân loại; trạng thái lỗi vẫn được ghi lại. */
  connect(): Promise<SdpTechnician> {
    if (this.connecting !== null) return this.connecting
    this.emit('starting')
    this.connecting = resolveSdpTechnician(this.client, this.opts.loginName)
      .then((technician) => {
        this.technicianValue = technician
        this.lastErrorCode = undefined
        this.emit('ready')
        return technician
      })
      .catch((error: unknown) => {
        const nexa = NexaError.wrap(error, ERROR_CODES.UPSTREAM_UNAVAILABLE)
        this.technicianValue = undefined
        this.lastErrorCode = nexa.code
        this.emit('error')
        throw nexa
      })
      .finally(() => {
        this.connecting = null
      })
    return this.connecting
  }

  /** Bề mặt `McpSource` của mcp-lifecycle: lỗi đã thành trạng thái, không chặn việc lưu cấu hình. */
  async start(): Promise<void> {
    await this.connect()
  }

  stop(): Promise<void> {
    this.technicianValue = undefined
    this.lastErrorCode = ERROR_CODES.SDP_CONFIG_REQUIRED
    this.emit('stopped')
    return Promise.resolve()
  }

  private emit(state: McpStatusEvent['state']): void {
    this.opts.onStatus?.({
      system: 'sdp',
      state,
      ...(state === 'error' && this.lastErrorCode !== undefined
        ? { errorCode: this.lastErrorCode }
        : {}),
      toolCount: state === 'ready' ? this.source.availableTools().length : 0,
    })
  }
}
