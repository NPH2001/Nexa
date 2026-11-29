import { describe, expect, it } from 'vitest'
import {
  detectSignals,
  normalizeQuestion,
  selectPreset,
  selectPresetForHistory,
} from './tool-preset-selector.js'

describe('normalizeQuestion', () => {
  it('bỏ dấu và hạ chữ thường', () => {
    expect(normalizeQuestion('Tạo Cho Tôi Một Task')).toBe('tao cho toi mot task')
  })

  it('xử lý đ/Đ — không nằm trong dải dấu tổ hợp Unicode', () => {
    expect(normalizeQuestion('Đóng issue này')).toBe('dong issue nay')
  })

  it('giữ nguyên chuỗi đã không dấu', () => {
    expect(normalizeQuestion('tao issue moi')).toBe('tao issue moi')
  })
})

describe('bảng quyết định hai trục (ADR 0009)', () => {
  const cases: readonly [string, string][] = [
    ['Cho tôi xem issue PRJ-12 đang ở trạng thái nào', 'jira-read'],
    ['Liệt kê các bug trong sprint hiện tại', 'jira-read'],
    ['Tạo cho tôi một task mới trong Jira', 'jira-full'],
    ['Cập nhật assignee của ticket này', 'jira-full'],
    ['Tìm trang wiki về quy trình onboarding', 'confluence-read'],
    ['Nội dung tài liệu hướng dẫn cài đặt là gì', 'confluence-read'],
    ['Tạo một trang Confluence tổng hợp', 'confluence-full'],
    ['Cập nhật trang wiki đó giúp tôi', 'confluence-full'],
    ['So sánh issue PRJ-1 với trang wiki mô tả nó', 'all-read'],
    ['Đọc các bug trong sprint rồi tạo một trang Confluence tổng hợp', 'all'],
    ['Tóm tắt file này giúp tôi', 'all-read'],
    ['Viết lại đoạn văn cho gọn hơn', 'all-read'],
  ]

  for (const [question, expected] of cases) {
    it(`"${question}" → ${expected}`, () => {
      expect(selectPreset(question)).toBe(expected)
    })
  }
})

describe('Microsoft 365 và ServiceDesk Plus (openspec connect-microsoft-365-and-sdp)', () => {
  const cases: readonly [string, string][] = [
    ['Hôm nay tôi có cuộc họp nào?', 'm365-read'],
    ['Tìm mail của anh Nam về hợp đồng', 'm365-read'],
    ['Đọc tin nhắn Teams mới nhất', 'm365-read'],
    ['Trả lời email đó giúp tôi', 'm365-full'],
    ['Gửi mail cho chị Lan', 'm365-full'],
    ['Liệt kê request SDP đang mở', 'sdp-read'],
    ['Thêm ghi chú vào yêu cầu hỗ trợ 1234 trên service desk', 'sdp-full'],
    ['So sánh ticket SDP với mail khách hàng', 'all-read'],
  ]

  for (const [question, expected] of cases) {
    it(`"${question}" → ${expected}`, () => {
      expect(selectPreset(question)).toBe(expected)
    })
  }

  it('không nhận "lịch sử" hay "thử" là tín hiệu Microsoft 365', () => {
    expect(detectSignals('Xem lịch sử thay đổi của issue').m365).toBe(false)
    expect(detectSignals('Thử lại giúp tôi').m365).toBe(false)
  })
})

describe('nhận dạng dấu hiệu', () => {
  it('nhận issue key trên chuỗi gốc dù không có từ khoá Jira nào khác', () => {
    expect(selectPreset('PRJ-1234 sao rồi')).toBe('jira-read')
    expect(detectSignals('PRJ-1234 sao rồi').jira).toBe(true)
  })

  it('không nhận issue key khi viết chữ thường', () => {
    expect(detectSignals('prj-1234 sao rồi').jira).toBe(false)
  })

  it('không khớp nhầm tiền tố kỹ thuật thành issue key', () => {
    for (const s of [
      'File này encode UTF-8 phải không',
      'Theo RFC-2119 thì sao',
      'Bản vá cho CVE-2024 chưa',
    ]) {
      expect(detectSignals(s).jira, s).toBe(false)
    }
  })

  it('"trạng thái" không bị coi là dấu hiệu Confluence', () => {
    // "trạng thái" bỏ dấu thành "trang thai", chứa "trang". Nếu không gỡ cụm này thì mọi câu
    // hỏi về trạng thái issue sẽ bị đẩy sang nhánh hai-hệ và mất hết phần tiết kiệm.
    const signals = detectSignals('Chuyển trạng thái issue PRJ-1 sang Done')
    expect(signals.confluence).toBe(false)
    expect(signals.jira).toBe(true)
    expect(selectPreset('Chuyển trạng thái issue PRJ-1 sang Done')).toBe('jira-full')
  })

  it('"hoạt động" và "gần đây" không bị coi là ý định write', () => {
    // Lý do `dong` và `gan` bị bỏ khỏi danh sách động từ write — xem comment trong selector.
    expect(detectSignals('Xem hoạt động gần đây của issue PRJ-1').write).toBe(false)
    expect(selectPreset('Xem hoạt động gần đây của issue PRJ-1')).toBe('jira-read')
  })

  it('nhận ý định write khi gõ không dấu', () => {
    expect(detectSignals('tao issue moi').write).toBe(true)
    expect(selectPreset('tao issue moi')).toBe('jira-full')
  })

  it('nhận động từ tiếng Anh trộn trong câu tiếng Việt', () => {
    expect(selectPreset('update cái ticket này giúp tôi')).toBe('jira-full')
  })

  it('không khớp từ khoá nằm trong một từ dài hơn', () => {
    expect(detectSignals('taobao la gi').write).toBe(false)
    expect(detectSignals('multitasking').jira).toBe(false)
  })

  it('chuỗi rỗng và chuỗi toàn khoảng trắng → all-read', () => {
    expect(selectPreset('')).toBe('all-read')
    expect(selectPreset('   ')).toBe('all-read')
  })
})

describe('tính xác định', () => {
  it('cùng câu hỏi cho cùng kết quả qua 100 lần gọi', () => {
    const question = 'Tạo cho tôi một task trong Jira và cập nhật trang wiki'
    const first = selectPreset(question)
    for (let i = 0; i < 100; i++) expect(selectPreset(question)).toBe(first)
  })

  it('không phụ thuộc thứ tự gọi giữa các câu hỏi khác nhau', () => {
    const a = selectPreset('Liệt kê bug trong sprint')
    selectPreset('Tạo trang Confluence')
    expect(selectPreset('Liệt kê bug trong sprint')).toBe(a)
  })
})

describe('lấy câu hỏi từ history', () => {
  it('dùng message user cuối cùng, không phải message đầu', () => {
    expect(
      selectPresetForHistory([
        { role: 'user', content: 'Tạo một trang Confluence' },
        { role: 'assistant', content: 'Đã xong' },
        { role: 'user', content: 'Giờ xem issue PRJ-9' },
      ]),
    ).toBe('jira-read')
  })

  it('bỏ qua message assistant kể cả khi nó chứa từ khoá', () => {
    expect(
      selectPresetForHistory([
        { role: 'user', content: 'Tóm tắt giúp tôi' },
        { role: 'assistant', content: 'Tôi sẽ tạo một trang Confluence' },
      ]),
    ).toBe('all-read')
  })

  it('history rỗng hoặc không có message user → all-read', () => {
    expect(selectPresetForHistory([])).toBe('all-read')
    expect(selectPresetForHistory([{ role: 'system', content: 'tạo trang wiki' }])).toBe('all-read')
  })
})

describe('ADR 0010 — Redmine và XWiki', () => {
  const ALL = ['jira', 'confluence', 'redmine', 'xwiki'] as const

  it('gọi tên Redmine ⇒ preset Redmine', () => {
    expect(selectPreset('liệt kê issue Redmine đang giao cho tôi', ALL)).toBe('redmine-read')
    expect(selectPreset('tạo issue Redmine cho dự án ABC', ALL)).toBe('redmine-full')
  })

  it('log time và "#123" là tín hiệu Redmine', () => {
    expect(selectPreset('log time 2 giờ hôm nay', ALL)).toBe('redmine-read')
    expect(selectPreset('xem #1234 giúp tôi', ALL)).toBe('redmine-read')
    expect(detectSignals('dùng C#1 để viết', ALL).redmine).toBe(false)
  })

  it('gọi tên XWiki ⇒ preset XWiki, kể cả khi câu có chữ "trang"', () => {
    expect(selectPreset('tìm trang hướng dẫn trên XWiki', ALL)).toBe('xwiki-read')
    expect(selectPreset('sửa trang XWiki Sales.Plan', ALL)).toBe('xwiki-full')
  })

  it('từ chung chỉ trỏ tới hệ thống đang khả dụng', () => {
    // Chỉ cấu hình Redmine: "tạo task" phải ra preset Redmine, không phải jira-full rỗng tool.
    expect(selectPreset('tạo task mới', ['redmine'])).toBe('redmine-full')
    expect(selectPreset('tìm trang hướng dẫn', ['xwiki'])).toBe('xwiki-read')
    // Có cả Jira và Redmine: "task" mơ hồ ⇒ preset rộng.
    expect(selectPreset('liệt kê task của tôi', ['jira', 'redmine'])).toBe('all-read')
  })

  it('gọi tên một hệ thống thì từ chung không kéo hệ thống cùng nhóm vào', () => {
    expect(selectPreset('issue Redmine #12 sao rồi', ALL)).toBe('redmine-read')
    expect(selectPreset('issue PRJ-12 sao rồi', ALL)).toBe('jira-read')
  })

  it('câu nhắc hai hệ thống khác nhóm ⇒ all/all-read', () => {
    expect(selectPreset('tạo issue Redmine từ trang XWiki này', ALL)).toBe('all')
  })

  it('không truyền available ⇒ hành vi trước ADR 0010 (Jira/Confluence)', () => {
    expect(selectPreset('tạo task mới')).toBe('jira-full')
    expect(selectPreset('tìm trang hướng dẫn')).toBe('confluence-read')
  })
})
