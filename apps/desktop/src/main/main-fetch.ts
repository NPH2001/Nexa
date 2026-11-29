import { session } from 'electron'

/**
 * Mọi request mạng của MAIN process (SDP, Microsoft Graph, feed công việc tự động) đi qua đây.
 *
 * Không dùng `net.fetch` mặc định: nó chạy trên `defaultSession`, nơi `applySessionHardening`
 * (window.ts) huỷ mọi request không cục bộ để chặn renderer gọi ra ngoài — request của main bị
 * huỷ theo với `net::ERR_BLOCKED_BY_CLIENT`. Session riêng vẫn là stack mạng Chromium, nên vẫn
 * dùng kho chứng chỉ của Windows (CA nội bộ cho máy chủ on-prem, D7 của
 * `connect-microsoft-365-and-sdp`) và proxy hệ thống. Không có tiền tố `persist:` nên không ghi
 * cookie/cache xuống đĩa.
 */
export const MAIN_FETCH_PARTITION = 'nexa-main-fetch'

export function mainProcessFetch(url: string, init: RequestInit): Promise<Response> {
  return session.fromPartition(MAIN_FETCH_PARTITION).fetch(url, init)
}
