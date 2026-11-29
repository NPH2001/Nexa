import { matchesAllowlist } from '@nexa/security'

/**
 * Link nào từ renderer được mở bằng trình mặc định của hệ điều hành — một nơi duy nhất cho mọi
 * link: bản tin, câu trả lời của model, màn cài đặt.
 *
 * Mọi cửa sổ mới đều bị chặn (§11.1); link chỉ mở khi là https tới đúng host Microsoft, host của một
 * kết nối người dùng đã cấu hình, hoặc host trong `allowedDomains` của tổ chức. Allowlist rỗng
 * **không** có nghĩa là mở mọi host (phản biện trục 1, F5): model bị chèn chỉ dẫn có thể sinh link
 * `https://attacker/…?d=<dữ liệu>`, và một cú click là dữ liệu rời máy. Không khớp thì không mở —
 * renderer không bao giờ tự chọn được đích.
 */
export const MICROSOFT_LINK_HOSTS: readonly string[] = [
  'outlook.office.com',
  'outlook.office365.com',
  'teams.microsoft.com',
  'teams.cloud.microsoft',
]

export function isOpenableExternalUrl(
  raw: string,
  configuredBaseUrls: readonly string[],
  allowedDomains: readonly string[],
): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false
  const host = url.hostname.toLowerCase()
  if (MICROSOFT_LINK_HOSTS.includes(host)) return true
  if (allowedDomains.length > 0 && matchesAllowlist(host, allowedDomains)) return true
  return configuredBaseUrls.some((base) => {
    try {
      return new URL(base).hostname.toLowerCase() === host
    } catch {
      return false
    }
  })
}
