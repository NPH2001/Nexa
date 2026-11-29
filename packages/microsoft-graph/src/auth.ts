import {
  ERROR_CODES,
  NexaError,
  type FeatureFlags,
  type M365Account,
  type M365Status,
} from '@nexa/shared-types'
import type { Logger } from '@nexa/observability'

/**
 * Bề mặt tối thiểu của `PublicClientApplication` (MSAL Node, có `NativeBrokerPlugin`) mà Nexa
 * dùng. Viết thành interface để package này không import MSAL: bản thật được dựng ở main process
 * (nơi có module native của broker), test inject bản giả.
 */
export interface MsalAccountLike {
  readonly homeAccountId: string
  readonly username: string
  readonly name?: string
}

export interface MsalTokenResult {
  readonly accessToken: string
  readonly account: MsalAccountLike | null
}

export interface MsalClientLike {
  getAllAccounts(): Promise<readonly MsalAccountLike[]>
  acquireTokenSilent(request: {
    scopes: string[]
    account: MsalAccountLike
  }): Promise<MsalTokenResult>
  /** `prompt: 'none'` qua broker = đăng nhập im lặng bằng tài khoản Windows (SignInSilently). */
  acquireTokenInteractive(request: {
    scopes: string[]
    prompt?: 'none'
    windowHandle?: Buffer
  }): Promise<MsalTokenResult>
  signOut(request: { account: MsalAccountLike }): Promise<void>
}

/** Nguồn access token cho Graph. KHÔNG BAO GIỜ mở hộp thoại — lời gọi nền thất bại thì báo lỗi. */
export interface TokenProvider {
  getAccessToken(): Promise<string>
}

/**
 * Scope delegated theo cờ đang bật (D3). `offline_access` để broker giữ refresh token; tắt cờ không
 * thu hồi consent đã cấp.
 */
export function scopesForFeatures(features: FeatureFlags): string[] {
  const scopes = ['User.Read', 'offline_access']
  if (features.outlookRead) scopes.push('Mail.Read', 'Calendars.Read')
  if (features.outlookSend) scopes.push('Mail.Send')
  if (features.teamsRead) scopes.push('Chat.Read')
  if (features.teamsSend) scopes.push('ChatMessage.Send')
  return scopes
}

const INTERACTION_CODES = new Set([
  'interaction_required',
  'login_required',
  'consent_required',
  'no_account_found',
  'no_tokens_found',
  'user_cancelled',
  'user_canceled',
])

function fieldOf(error: unknown, key: string): string {
  if (typeof error !== 'object' || error === null) return ''
  const value = (error as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : ''
}

/**
 * Ánh xạ lỗi MSAL/broker sang mã của Nexa. `safeDetail` chỉ mang mã lỗi (AADSTS…, errorCode) —
 * message gốc của Entra có thể chứa UPN hay tên tenant.
 */
export function mapMsalError(error: unknown): NexaError {
  if (error instanceof NexaError) return error
  const text = [
    fieldOf(error, 'name'),
    fieldOf(error, 'errorCode'),
    fieldOf(error, 'errorMessage'),
    fieldOf(error, 'message'),
  ].join(' ')
  const aadsts = /AADSTS\d+/.exec(text)?.[0]
  const code = fieldOf(error, 'errorCode')
  const detail = aadsts ?? (code !== '' ? code : 'msal error')
  if (aadsts === 'AADSTS65001') {
    return new NexaError(ERROR_CODES.M365_CONSENT_REQUIRED, { safeDetail: detail })
  }
  if (aadsts !== undefined && /^AADSTS53\d{3}$/.test(aadsts)) {
    return new NexaError(ERROR_CODES.M365_POLICY_BLOCKED, { safeDetail: detail })
  }
  if (
    fieldOf(error, 'name') === 'InteractionRequiredAuthError' ||
    INTERACTION_CODES.has(code) ||
    /interaction.?required/i.test(text)
  ) {
    return new NexaError(ERROR_CODES.M365_AUTH_REQUIRED, { safeDetail: detail })
  }
  return new NexaError(ERROR_CODES.UPSTREAM_UNAVAILABLE, { safeDetail: `microsoft 365: ${detail}` })
}

export interface M365AuthOptions {
  /** null khi policy chưa có clientId/tenantId. */
  readonly client: MsalClientLike | null
  /** false khi không có broker WAM (không phải Windows). */
  readonly brokerAvailable: boolean
  readonly features: () => FeatureFlags
  /** Handle cửa sổ Nexa để hộp thoại tài khoản của Windows gắn vào (chỉ dùng khi tương tác). */
  readonly windowHandle: () => Buffer | undefined
  readonly logger: Logger
  readonly onChange?: (status: M365Status) => void
}

/**
 * Phiên đăng nhập Microsoft 365 qua WAM (D2). Access token chỉ sống trong bộ nhớ main process và được
 * lấy lại trước mỗi lời gọi; broker tự refresh.
 */
export class M365Auth implements TokenProvider {
  private readonly opts: M365AuthOptions
  private account: MsalAccountLike | null = null
  private current: M365Status

  constructor(opts: M365AuthOptions) {
    this.opts = opts
    this.current = !opts.brokerAvailable
      ? { state: 'unsupported_platform', errorCode: ERROR_CODES.M365_UNSUPPORTED_PLATFORM }
      : opts.client === null
        ? { state: 'not_configured', errorCode: ERROR_CODES.M365_NOT_CONFIGURED }
        : { state: 'disconnected' }
  }

  get status(): M365Status {
    return this.current
  }

  get isConnected(): boolean {
    return this.current.state === 'connected'
  }

  /** Lúc khởi động: dùng lại tài khoản đã kết nối trước đó, im lặng. Không bao giờ mở hộp thoại. */
  async restore(): Promise<void> {
    const client = this.usableClient()
    if (client === null) return
    try {
      const [account] = await client.getAllAccounts()
      if (account === undefined) return
      const result = await client.acquireTokenSilent({ scopes: this.scopes(), account })
      this.connected(result.account ?? account)
    } catch (error) {
      this.failed(mapMsalError(error))
    }
  }

  /**
   * Người dùng bấm "Kết nối": thử im lặng bằng tài khoản Windows trước; chỉ khi broker đòi tương tác
   * mới mở hộp thoại của Windows, gắn với cửa sổ Nexa.
   */
  async connect(): Promise<M365Status> {
    const client = this.usableClient()
    if (client === null)
      throw new NexaError(this.current.errorCode ?? ERROR_CODES.M365_NOT_CONFIGURED)
    this.set({ state: 'connecting' })
    const scopes = this.scopes()
    try {
      let result: MsalTokenResult
      try {
        result = await client.acquireTokenInteractive({ scopes, prompt: 'none' })
      } catch (error) {
        if (mapMsalError(error).code !== ERROR_CODES.M365_AUTH_REQUIRED) throw error
        const windowHandle = this.opts.windowHandle()
        result = await client.acquireTokenInteractive({
          scopes,
          ...(windowHandle !== undefined ? { windowHandle } : {}),
        })
      }
      if (result.account === null) {
        throw new NexaError(ERROR_CODES.M365_AUTH_REQUIRED, {
          safeDetail: 'broker returned no account',
        })
      }
      this.connected(result.account)
      return this.current
    } catch (error) {
      const nexa = mapMsalError(error)
      this.failed(nexa)
      throw nexa
    }
  }

  /** Xoá tài khoản khỏi cache MSAL của Nexa. Không đăng xuất Windows hay Office. */
  async disconnect(): Promise<M365Status> {
    const client = this.usableClient()
    const account = this.account
    this.account = null
    if (client !== null) {
      try {
        if (account !== null) await client.signOut({ account })
      } catch (error) {
        this.opts.logger.warn('m365-signout-failed', { errorCode: mapMsalError(error).code })
      }
      this.set({ state: 'disconnected' })
    }
    return this.current
  }

  async getAccessToken(): Promise<string> {
    const client = this.usableClient()
    if (client === null)
      throw new NexaError(this.current.errorCode ?? ERROR_CODES.M365_NOT_CONFIGURED)
    if (this.account === null) throw new NexaError(ERROR_CODES.M365_AUTH_REQUIRED)
    try {
      const result = await client.acquireTokenSilent({
        scopes: this.scopes(),
        account: this.account,
      })
      return result.accessToken
    } catch (error) {
      const nexa = mapMsalError(error)
      // Làm mới nền thất bại: chỉ đổi trạng thái, KHÔNG mở hộp thoại (spec M365 auth).
      if (nexa.code === ERROR_CODES.M365_AUTH_REQUIRED) this.failed(nexa)
      throw nexa
    }
  }

  private usableClient(): MsalClientLike | null {
    return this.opts.brokerAvailable ? this.opts.client : null
  }

  private scopes(): string[] {
    return scopesForFeatures(this.opts.features())
  }

  private connected(account: MsalAccountLike): void {
    this.account = account
    const info: M365Account = { name: account.name ?? account.username, username: account.username }
    this.set({ state: 'connected', account: info })
  }

  private failed(error: NexaError): void {
    const state = error.code === ERROR_CODES.M365_AUTH_REQUIRED ? 'unauthenticated' : 'error'
    const account = this.current.account
    this.set({ state, errorCode: error.code, ...(account !== undefined ? { account } : {}) })
    this.opts.logger.warn('m365-auth-failed', { errorCode: error.code })
  }

  private set(status: M365Status): void {
    this.current = status
    this.opts.onChange?.(status)
  }
}
