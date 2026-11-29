/**
 * Link nào từ renderer được mở bằng trình mặc định của hệ điều hành.
 *
 * Mọi cửa sổ mới đều bị chặn (§11.1); link của bản tin (Outlook/Teams `webLink`, request SDP, issue
 * Redmine) đi qua đây và chỉ mở khi là https tới đúng host Microsoft hoặc host của một kết nối người
 * dùng đã cấu hình. Không khớp thì im lặng không mở — renderer không bao giờ tự chọn được đích.
 */
export const MICROSOFT_LINK_HOSTS: readonly string[] = [
  'outlook.office.com',
  'outlook.office365.com',
  'teams.microsoft.com',
  'teams.cloud.microsoft',
]

export function isOpenableExternalUrl(raw: string, configuredBaseUrls: readonly string[]): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false
  const host = url.hostname.toLowerCase()
  if (MICROSOFT_LINK_HOSTS.includes(host)) return true
  return configuredBaseUrls.some((base) => {
    try {
      return new URL(base).hostname.toLowerCase() === host
    } catch {
      return false
    }
  })
}
