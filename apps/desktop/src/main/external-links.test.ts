import { describe, expect, it } from 'vitest'
import { isOpenableExternalUrl } from './external-links.js'

describe('isOpenableExternalUrl', () => {
  const configured = ['https://sdp.corp.local', 'https://redmine.corp.local/']

  it('mở link Outlook/Teams và host của kết nối đã cấu hình', () => {
    expect(isOpenableExternalUrl('https://outlook.office.com/mail/id/AAMk', configured)).toBe(true)
    expect(isOpenableExternalUrl('https://teams.microsoft.com/l/chat/19:abc', configured)).toBe(true)
    expect(
      isOpenableExternalUrl('https://sdp.corp.local/WorkOrder.do?woMode=viewWO&woID=1', configured),
    ).toBe(true)
  })

  it('từ chối http, host lạ, subdomain giả và URL mang credential', () => {
    expect(isOpenableExternalUrl('http://outlook.office.com/mail', configured)).toBe(false)
    expect(isOpenableExternalUrl('https://evil.example/mail', configured)).toBe(false)
    expect(isOpenableExternalUrl('https://outlook.office.com.evil.example/', configured)).toBe(false)
    expect(isOpenableExternalUrl('https://user:pw@sdp.corp.local/', configured)).toBe(false)
    expect(isOpenableExternalUrl('javascript:alert(1)', configured)).toBe(false)
  })
})
