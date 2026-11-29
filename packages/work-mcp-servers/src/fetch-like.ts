/**
 * Bề mặt `fetch` mà client cần. Bản thật là `net.fetch` của Electron — đi qua stack mạng Chromium
 * nên dùng kho chứng chỉ của Windows, nơi CA nội bộ của tổ chức đã được cài (D7). `fetch` của Node
 * không đọc kho đó và sẽ từ chối máy chủ on-prem ký bằng CA nội bộ.
 */
export type FetchLike = (
  url: string,
  init: {
    readonly method: 'GET' | 'POST' | 'PUT'
    readonly headers: Record<string, string>
    readonly body?: string
    readonly redirect: 'manual'
    readonly signal: AbortSignal
  },
) => Promise<{
  readonly status: number
  /** Có ở `net.fetch`/`fetch` thật; Graph đọc `Retry-After`. Fake trong test có thể bỏ. */
  readonly headers?: { get(name: string): string | null }
  text(): Promise<string>
}>
