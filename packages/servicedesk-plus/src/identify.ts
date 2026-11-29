import { ERROR_CODES, NexaError } from '@nexa/shared-types'
import { asRecord } from '@nexa/atlassian-mcp-manager'
import type { SdpClient } from './client.js'

/** Technician mà PAT đang hành động thay — dùng cho bộ lọc "giao cho tôi" và dòng tài khoản của preview. */
export interface SdpTechnician {
  readonly id: string
  readonly name: string
}

/**
 * Tra technician theo tên tài khoản người dùng đã nhập (D7).
 *
 * SDP v3 on-prem không có endpoint "tôi là ai" ổn định qua các bản, nên tên tài khoản là cách Nexa
 * biết "tôi" là ai. Khớp không phân biệt hoa thường với `login_name`, hoặc `email_id` khi người
 * dùng nhập email. Lời gọi này cũng là phép thử PAT: PAT sai ném `SDP_AUTH_FAILED` từ client.
 *
 * ⚠️ Tên field `login_name` trong `search_fields` chưa đối chiếu với máy chủ của tổ chức (Q3).
 */
export async function resolveSdpTechnician(
  client: SdpClient,
  loginName: string,
): Promise<SdpTechnician> {
  const wanted = loginName.trim().toLowerCase()
  const body = await client.get('technicians', {
    list_info: { row_count: 25, search_fields: { login_name: loginName.trim() } },
  })
  const technicians = Array.isArray(body['technicians']) ? body['technicians'] : []
  for (const raw of technicians) {
    const t = asRecord(raw)
    if (t === null) continue
    const login = String(t['login_name'] ?? '').toLowerCase()
    const email = String(t['email_id'] ?? '').toLowerCase()
    if ((login !== '' && login === wanted) || (email !== '' && email === wanted)) {
      return { id: String(t['id']), name: String(t['name'] ?? loginName) }
    }
  }
  throw new NexaError(ERROR_CODES.SDP_ACCOUNT_NOT_FOUND, {
    safeDetail: `no technician matches the configured login (${String(technicians.length)} candidates)`,
  })
}
