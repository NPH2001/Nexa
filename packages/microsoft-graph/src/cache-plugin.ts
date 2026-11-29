/**
 * Plugin cache của MSAL lưu metadata tài khoản qua secure storage của Nexa (spec M365 auth: "Metadata
 * cache của MSAL SHALL được lưu qua secure storage"). Với broker WAM, refresh token nằm trong kho của
 * Windows; thứ còn lại ở đây là để `getAllAccounts` nhớ tài khoản qua lần khởi động sau.
 *
 * Kiểu viết theo cấu trúc (`ICachePlugin`/`TokenCacheContext` của MSAL) để package không import MSAL.
 */
export interface CacheStore {
  get(): string | null
  set(value: string): void
}

export interface TokenCacheContextLike {
  readonly cacheHasChanged: boolean
  readonly tokenCache: { serialize(): string; deserialize(data: string): void }
}

export function secureCachePlugin(store: CacheStore): {
  beforeCacheAccess(ctx: TokenCacheContextLike): Promise<void>
  afterCacheAccess(ctx: TokenCacheContextLike): Promise<void>
} {
  return {
    beforeCacheAccess(ctx) {
      const data = store.get()
      if (data !== null) ctx.tokenCache.deserialize(data)
      return Promise.resolve()
    },
    afterCacheAccess(ctx) {
      if (ctx.cacheHasChanged) store.set(ctx.tokenCache.serialize())
      return Promise.resolve()
    },
  }
}
