import { ERROR_CODES, type ErrorCode, type FeatureFlags } from '@nexa/shared-types'
import type { Logger } from '@nexa/observability'
import { DirectToolSource, type FetchLike } from '@nexa/work-mcp-servers'
import type { M365Auth } from './auth.js'
import { GraphClient } from './graph-client.js'
import { OUTLOOK_WEB_URL, TEAMS_WEB_URL, buildGraphTools, createGraphExecutor } from './tools.js'

export interface M365SessionOptions {
  readonly auth: M365Auth
  readonly fetch: FetchLike
  readonly timeZone: string
  readonly timeoutMs?: number
  readonly features: () => FeatureFlags
  readonly logger: Logger
}

/**
 * Microsoft 365 đã ghép: phiên đăng nhập WAM, Graph client và nguồn tool cho router. Tool chỉ hiện
 * khi đã kết nối; ngắt kết nối là tool biến mất ngay (spec M365 auth).
 */
export class M365Session {
  readonly auth: M365Auth
  readonly graph: GraphClient
  readonly source: DirectToolSource

  constructor(opts: M365SessionOptions) {
    this.auth = opts.auth
    this.graph = new GraphClient({
      tokens: opts.auth,
      fetch: opts.fetch,
      timeZone: opts.timeZone,
      ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    })
    this.source = new DirectToolSource({
      label: 'Microsoft 365',
      registry: buildGraphTools(),
      features: opts.features,
      isConnected: () => opts.auth.isConnected,
      unavailableCode: () => this.unavailableCode,
      execute: createGraphExecutor(this.graph),
      targetSystemUrl: (system) =>
        system === 'outlook' ? OUTLOOK_WEB_URL : system === 'teams' ? TEAMS_WEB_URL : '',
      actingAccount: (system) =>
        system === 'outlook' || system === 'teams' ? opts.auth.status.account?.username : undefined,
      logger: opts.logger,
    })
  }

  get unavailableCode(): ErrorCode | undefined {
    if (this.auth.isConnected) return undefined
    return this.auth.status.errorCode ?? ERROR_CODES.M365_AUTH_REQUIRED
  }
}
