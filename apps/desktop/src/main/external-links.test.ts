import { describe, expect, it } from 'vitest'
import { isOpenableExternalUrl } from './external-links.js'

describe('isOpenableExternalUrl', () => {
  const configured = ['https://sdp.corp.local', 'https://redmine.corp.local/']

  it('mở link Outlook/Teams và host của kết nối đã cấu hình', () => {
    expect(isOpenableExternalUrl('https://outlook.office.com/mail/id/AAMk', configured, [])).toBe(
      true,
    )
    expect(isOpenableExternalUrl('https://teams.microsoft.com/l/chat/19:abc', configured, [])).toBe(
      true,
    )
    expect(
      isOpenableExternalUrl(
        'https://sdp.corp.local/WorkOrder.do?woMode=viewWO&woID=1',
        configured,
        [],
      ),
    ).toBe(true)
  })

  it('từ chối http, host lạ, subdomain giả và URL mang credential', () => {
    expect(isOpenableExternalUrl('http://outlook.office.com/mail', configured, [])).toBe(false)
    expect(isOpenableExternalUrl('https://evil.example/mail', configured, [])).toBe(false)
    expect(isOpenableExternalUrl('https://outlook.office.com.evil.example/', configured, [])).toBe(
      false,
    )
    expect(isOpenableExternalUrl('https://user:pw@sdp.corp.local/', configured, [])).toBe(false)
    expect(isOpenableExternalUrl('javascript:alert(1)', configured, [])).toBe(false)
  })
})

describe('isOpenableExternalUrl — allowlist tổ chức (F5)', () => {
  it('allowlist rỗng không mở host lạ — link do model sinh không mang được dữ liệu đi', () => {
    expect(isOpenableExternalUrl('https://attacker.example/c?d=han-muc-2-ty', [], [])).toBe(false)
  })

  it('allowlist có thì mở host khớp, và vẫn chặn http hay userinfo', () => {
    const allowed = ['*.corp.local']
    expect(isOpenableExternalUrl('https://wiki.corp.local/x', [], allowed)).toBe(true)
    expect(isOpenableExternalUrl('https://attacker.example/x', [], allowed)).toBe(false)
    expect(isOpenableExternalUrl('http://wiki.corp.local/x', [], allowed)).toBe(false)
    expect(isOpenableExternalUrl('https://u:p@wiki.corp.local/x', [], allowed)).toBe(false)
  })
})
