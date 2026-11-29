import { ERROR_CODES, NexaError } from '@nexa/shared-types'
import type { Logger } from '@nexa/observability'
import { secureCachePlugin, type CacheStore, type MsalClientLike } from '@nexa/microsoft-graph'

export interface MsalSetup {
  readonly client: MsalClientLike | null
  readonly brokerAvailable: boolean
}

/**
 * Dựng `PublicClientApplication` có broker WAM (D2).
 *
 * Chỉ nạp MSAL trên Windows, bằng `import()` động: `@azure/msal-node-extensions` kéo theo module
 * native của broker, và trên Linux/macOS Nexa không dùng broker (spec: "SHALL NOT thử luồng đăng nhập
 * khác"). Không có fallback trình duyệt: `openBrowser` luôn từ chối.
 */
export async function createMsalSetup(opts: {
  readonly platform: NodeJS.Platform
  readonly clientId: string | undefined
  readonly tenantId: string | undefined
  readonly cache: CacheStore
  readonly logger: Logger
}): Promise<MsalSetup> {
  if (opts.platform !== 'win32') return { client: null, brokerAvailable: false }
  try {
    const { NativeBrokerPlugin } = await import('@azure/msal-node-extensions')
    const broker = new NativeBrokerPlugin()
    if (!broker.isBrokerAvailable) return { client: null, brokerAvailable: false }
    if (opts.clientId === undefined || opts.tenantId === undefined) {
      return { client: null, brokerAvailable: true }
    }
    const msal = await import('@azure/msal-node')
    const app = new msal.PublicClientApplication({
      auth: {
        clientId: opts.clientId,
        authority: `https://login.microsoftonline.com/${opts.tenantId}`,
      },
      broker: { nativeBrokerPlugin: broker },
      cache: { cachePlugin: secureCachePlugin(opts.cache) },
      // Log của MSAL có thể mang UPN/tenant: tắt hẳn, kể cả PII.
      system: {
        loggerOptions: {
          piiLoggingEnabled: false,
          logLevel: msal.LogLevel.Error,
          loggerCallback: () => undefined,
        },
      },
    })
    const client: MsalClientLike = {
      getAllAccounts: () => app.getAllAccounts(),
      acquireTokenSilent: (request) =>
        app.acquireTokenSilent({ scopes: request.scopes, account: request.account as never }),
      acquireTokenInteractive: (request) =>
        app.acquireTokenInteractive({
          scopes: request.scopes,
          ...(request.prompt !== undefined ? { prompt: request.prompt } : {}),
          ...(request.windowHandle !== undefined ? { windowHandle: request.windowHandle } : {}),
          openBrowser: () =>
            Promise.reject(
              new NexaError(ERROR_CODES.M365_AUTH_REQUIRED, {
                safeDetail: 'browser fallback disabled',
              }),
            ),
        }),
      signOut: (request) => app.signOut({ account: request.account as never }),
    }
    return { client, brokerAvailable: true }
  } catch (error) {
    opts.logger.warn('m365-broker-load-failed', { errorCode: NexaError.wrap(error).code })
    return { client: null, brokerAvailable: false }
  }
}
