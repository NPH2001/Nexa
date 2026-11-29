import {
  ERROR_CODES,
  NexaError,
  isWriteRisk,
  type ErrorCode,
  type FeatureFlags,
  type McpTargetSystem,
  type McpToolCallOutcome,
  type McpToolSource,
  type ToolDefinition,
  type ToolResultSummary,
} from '@nexa/shared-types'
import type { Logger } from '@nexa/observability'
import { validateToolInput } from './validate-input.js'

/**
 * Thực thi một tool bằng REST, trả text thô (thường là JSON) để `summarizeResult` rút gọn.
 * Ném `NexaError` khi thất bại — đã phân loại theo hệ thống đích.
 */
export type DirectToolExecutor = (
  definition: ToolDefinition,
  args: Record<string, unknown>,
) => Promise<string>

export interface DirectToolSourceOptions {
  /** Tên hiển thị trong lỗi và log, ví dụ "Microsoft 365". */
  readonly label: string
  readonly registry: readonly ToolDefinition[]
  readonly features: () => FeatureFlags
  /**
   * Kết nối đã xác thực chưa. Thay cho "server công bố tool" của MCP: REST không có `tools/list`,
   * danh mục do Nexa quyết định, nên điều kiện duy nhất còn lại là có credential dùng được.
   */
  readonly isConnected: () => boolean
  /** Mã lỗi khi chưa kết nối — router trả mã này cho model và UI. */
  readonly unavailableCode: () => ErrorCode | undefined
  readonly execute: DirectToolExecutor
  /** URL web hệ thống đích cho preview; rỗng nếu source không phục vụ hệ thống đó. */
  readonly targetSystemUrl: (system: McpTargetSystem) => string
  readonly actingAccount: (system: McpTargetSystem) => string | undefined
  readonly logger: Logger
}

/**
 * Nguồn tool gọi REST trực tiếp, không qua MCP server (openspec `connect-microsoft-365-and-sdp`, D1).
 *
 * Cùng hợp đồng với `RemoteMcpServer`: registry viết tay ∧ feature flag ∧ kết nối sẵn sàng, cổng
 * `resolveCallable` duy nhất, không kiểm tra approval ở đây. Router và `AgentRuntime` không phân
 * biệt được hai loại source — đó là điểm chính của thiết kế.
 */
export class DirectToolSource implements McpToolSource {
  private readonly opts: DirectToolSourceOptions
  private readonly log: Logger

  constructor(opts: DirectToolSourceOptions) {
    this.opts = opts
    this.log = opts.logger.child({ module: 'direct-tool-source', source: opts.label })
  }

  get isReady(): boolean {
    return this.opts.isConnected()
  }

  get unavailableCode(): ErrorCode | undefined {
    return this.isReady ? undefined : this.opts.unavailableCode()
  }

  availableTools(): ToolDefinition[] {
    if (!this.isReady) return []
    const features = this.opts.features()
    return this.opts.registry.filter((d) => features[d.requiredFeature] === true)
  }

  findTool(name: string): ToolDefinition | null {
    return this.opts.registry.find((d) => d.name === name) ?? null
  }

  resolveCallable(name: string): ToolDefinition {
    const definition = this.findTool(name)
    if (definition === null) {
      throw new NexaError(ERROR_CODES.TOOL_NOT_ALLOWED, {
        safeDetail: `"${name}" is not in the Nexa tool registry`,
      })
    }
    if (this.opts.features()[definition.requiredFeature] !== true) {
      throw new NexaError(ERROR_CODES.TOOL_NOT_ALLOWED, {
        safeDetail: `feature "${definition.requiredFeature}" is disabled`,
      })
    }
    if (!this.isReady) {
      throw new NexaError(this.opts.unavailableCode() ?? ERROR_CODES.MCP_SERVER_UNAVAILABLE, {
        safeDetail: `${this.opts.label} is not connected`,
      })
    }
    return definition
  }

  validateInput(definition: ToolDefinition, rawArgs: unknown): Record<string, unknown> {
    return validateToolInput(definition, rawArgs)
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallOutcome> {
    const definition = this.resolveCallable(name)
    const started = Date.now()
    try {
      const rawText = await this.opts.execute(definition, args)
      this.log.tool('direct-tool-called', {
        toolName: definition.name,
        phase: 'done',
        riskLevel: definition.riskLevel,
        durationMs: Date.now() - started,
        resultChars: rawText.length,
      })
      const summary =
        definition.summarizeResult?.(rawText) ??
        ({ forModel: rawText, forUser: 'Đã thực hiện' } satisfies ToolResultSummary)
      return { summary, rawText }
    } catch (error) {
      const nexa = NexaError.wrap(error, ERROR_CODES.UPSTREAM_UNAVAILABLE)
      this.log.tool('direct-tool-called', {
        toolName: definition.name,
        phase: 'failed',
        riskLevel: definition.riskLevel,
        durationMs: Date.now() - started,
        errorCode: nexa.code,
      })
      throw nexa
    }
  }

  canCallReadTool(name: string): boolean {
    const definition = this.findTool(name)
    return (
      definition !== null &&
      !isWriteRisk(definition.riskLevel) &&
      this.isReady &&
      this.opts.features()[definition.requiredFeature] === true
    )
  }

  targetSystemUrl(system: McpTargetSystem): string {
    return this.opts.targetSystemUrl(system)
  }

  actingAccount(system: McpTargetSystem): string | undefined {
    return this.opts.actingAccount(system)
  }
}
