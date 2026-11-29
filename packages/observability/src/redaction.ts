/**
 * Redaction — §11.1 "Redact log: token, prompt, content file, dữ liệu Jira/Confluence"
 * và §15.1 (bảng "Không được ghi").
 *
 * Ba lớp bảo vệ, cố ý chồng lên nhau vì mỗi lớp đều có thể bị qua mặt:
 *   1. Denylist theo TÊN TRƯỜNG   — bắt `{ apiKey: '...' }`
 *   2. Registry giá trị bí mật     — bắt secret bị nhét vào chuỗi tự do
 *   3. Pattern nhận dạng           — bắt secret chưa kịp đăng ký (Bearer, JWT, URL có credential)
 */

export const REDACTED = '[REDACTED]'
const REDACTED_CONTENT = '[CONTENT_REDACTED]'

/**
 * Tên trường bị cấm ghi giá trị. So khớp không phân biệt hoa/thường và bỏ qua `_`/`-`,
 * nên `api_key`, `apiKey`, `API-KEY` đều dính.
 */
const SECRET_FIELD_NAMES = new Set([
  'apikey',
  'api',
  'key',
  'secret',
  'token',
  'accesstoken',
  'refreshtoken',
  'personaltoken',
  'personalaccesstoken',
  'pat',
  'password',
  'passwd',
  'pwd',
  'authorization',
  'auth',
  'credential',
  'credentials',
  'cookie',
  'setcookie',
  'sessionid',
  'privatekey',
  'masterkey',
  'litellmapikey',
  'jirapat',
  'confluencepat',
  /** Header gateway mang API key Redmine (`x-mcp-redmine-x-redmine-api-key`, ADR 0010). */
  'xmcpredminexredmineapikey',
  'redmineapikey',
  /** Header REST API v3 của ServiceDesk Plus mang PAT (openspec `connect-microsoft-365-and-sdp`). */
  'authtoken',
  'sdppat',
  /** Token MSAL nếu lỡ nằm trong một object được log (`accessToken` đã có ở trên). */
  'idtoken',
])

/**
 * Trường chứa nội dung nghiệp vụ/người dùng. Không phải secret, nhưng §15.1 cấm ghi:
 * prompt, response đầy đủ, nội dung file, payload nghiệp vụ đầy đủ.
 */
const CONTENT_FIELD_NAMES = new Set([
  'content',
  'contents',
  'text',
  'body',
  'prompt',
  'prompts',
  'message',
  'messages',
  'delta',
  'completion',
  'choices',
  'extractedtext',
  'payload',
  'arguments',
  'rawarguments',
  'input',
  'output',
  'result',
  'description',
  'summary',
  'title',
  'comment',
  'fields',
  'query',
])

function normalizeKey(key: string): string {
  return key.replace(/[_\-\s]/g, '').toLowerCase()
}

/** URL có credential nhúng: https://user:pass@host (§11.2 chặn hẳn dạng này). */
const URL_CREDENTIAL_RE = /\b([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi
/**
 * `Authorization: Bearer xxx` hoặc `Bearer xxx` trong text tự do.
 *
 * Có `:` trong lớp ký tự vì token XWiki có dạng `xwiki:XWiki.<user>/<n>/<secret>` (ADR 0010):
 * không có `:` thì regex dừng ở `xwiki` (5 ký tự, dưới ngưỡng 8) và bỏ qua cả token.
 */
const BEARER_RE = /\b(bearer\s+)[A-Za-z0-9._~+/=:-]{8,}/gi
/** JWT ba đoạn base64url. */
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g
/** Key kiểu OpenAI/LiteLLM. */
const SK_KEY_RE = /\bsk-[A-Za-z0-9_-]{16,}\b/g
/**
 * Atlassian PAT (Server/DC) thường là chuỗi base64-ish rất dài, không có khoảng trắng.
 *
 * KHÔNG đưa `/` vào lớp ký tự: nếu có, biểu thức sẽ nuốt trọn đường dẫn file
 * (`/home/user/project/node_modules/...`) và biến log chẩn đoán thành một dãy [REDACTED]
 * vô dụng — đúng lỗi đã gặp khi điều tra một sự cố khởi động thật.
 *
 * Base64 có chứa `/` vẫn được che bởi hai lớp còn lại: giá trị đã đăng ký, và các pattern
 * Bearer/JWT/sk-. Một secret vừa chưa đăng ký vừa chứa `/` gần như không xảy ra, vì mọi
 * credential đều đi qua `registerSecret` ngay khi được lưu hoặc đọc.
 */
const LONG_OPAQUE_RE = /\b[A-Za-z0-9+=_-]{40,}\b/g

/** Độ dài tối thiểu để một secret đã đăng ký được thay thế trong chuỗi tự do. */
const MIN_REGISTERED_SECRET_LEN = 6

export class Redactor {
  /** Sắp xếp giảm dần theo độ dài để secret dài được thay trước, tránh thay từng phần. */
  private secrets: string[] = []

  /**
   * Đăng ký một giá trị bí mật đang sống trong bộ nhớ.
   * Gọi ngay sau khi giải mã credential, TRƯỚC khi dùng nó (§6 "Không lưu/không gửi secret").
   */
  registerSecret(value: string | null | undefined): void {
    if (typeof value !== 'string') return
    const v = value.trim()
    if (v.length < MIN_REGISTERED_SECRET_LEN) return
    if (this.secrets.includes(v)) return
    this.secrets.push(v)
    this.secrets.sort((a, b) => b.length - a.length)
  }

  unregisterSecret(value: string | null | undefined): void {
    if (typeof value !== 'string') return
    this.secrets = this.secrets.filter((s) => s !== value.trim())
  }

  clearSecrets(): void {
    this.secrets = []
  }

  /** Số secret đang theo dõi — dùng cho test, không log ra. */
  get registeredCount(): number {
    return this.secrets.length
  }

  redactString(input: string): string {
    let out = input
    for (const secret of this.secrets) {
      if (secret.length === 0) continue
      out = out.split(secret).join(REDACTED)
    }
    out = out.replace(URL_CREDENTIAL_RE, `$1${REDACTED}@`)
    out = out.replace(BEARER_RE, `$1${REDACTED}`)
    out = out.replace(JWT_RE, REDACTED)
    out = out.replace(SK_KEY_RE, REDACTED)
    out = out.replace(LONG_OPAQUE_RE, (m) =>
      looksLikeProse(m) || looksLikeKebabIdentifier(m) ? m : REDACTED,
    )
    return out
  }

  /**
   * Làm sạch một cấu trúc bất kỳ trước khi ghi log.
   * Trả về giá trị MỚI — không sửa input.
   */
  redact(value: unknown, depth = 0): unknown {
    if (depth > 8) return '[DEPTH_LIMIT]'
    if (value === null || value === undefined) return value

    switch (typeof value) {
      case 'string':
        return this.redactString(value)
      case 'number':
      case 'boolean':
      case 'bigint':
        return value
      case 'function':
      case 'symbol':
        return '[UNSERIALIZABLE]'
      default:
        break
    }

    if (value instanceof Error) {
      // Message của lỗi upstream hay echo lại URL/payload → phải đi qua redactString.
      return { name: value.name, message: this.redactString(value.message) }
    }
    if (value instanceof Date) return value.toISOString()
    if (Buffer.isBuffer(value)) return `[BUFFER:${value.byteLength}B]`
    if (Array.isArray(value)) {
      if (value.length > 50) {
        return [...value.slice(0, 50).map((v) => this.redact(v, depth + 1)), '[TRUNCATED]']
      }
      return value.map((v) => this.redact(v, depth + 1))
    }

    const out: Record<string, unknown> = {}
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      const nk = normalizeKey(key)
      if (SECRET_FIELD_NAMES.has(nk)) {
        out[key] = REDACTED
      } else if (CONTENT_FIELD_NAMES.has(nk)) {
        out[key] = typeof raw === 'string' ? `${REDACTED_CONTENT}:${raw.length}` : REDACTED_CONTENT
      } else {
        out[key] = this.redact(raw, depth + 1)
      }
    }
    return out
  }
}

/**
 * Chuỗi dài toàn chữ cái + có nguyên âm rải đều thì nhiều khả năng là văn xuôi (ví dụ một câu
 * tiếng Anh không dấu cách bị nối), không phải token. Tránh redact nhầm nội dung vô hại.
 */
function looksLikeProse(s: string): boolean {
  if (/[+/=_-]/.test(s)) return false
  const vowels = (s.match(/[aeiouAEIOU]/g) ?? []).length
  return vowels / s.length > 0.25
}

/** Đoạn dài nhất mà một "từ" trong định danh kebab/snake được phép có. */
const MAX_IDENTIFIER_SEGMENT_LEN = 16

/**
 * Định danh dạng kebab/snake gồm nhiều từ — ví dụ
 * `x-mcp-atlassian-x-atlassian-jira-personal-token` (46 ký tự).
 *
 * `looksLikeProse` loại thẳng mọi chuỗi có `-`/`_`, nên trước bản vá này MỌI tên header của gateway
 * đều thành `[REDACTED]`: log chẩn đoán `mcp-http-down` ghi 13 tên header thì 8 cái bị che, đúng
 * lúc câu hỏi cần trả lời là "request có mang header nào". Đây là false positive thuần: cái bị che
 * là TÊN trường, không phải giá trị.
 *
 * Điều kiện chặt để không nới lỏng lớp phòng thủ: mọi đoạn phải là chữ cái (không chữ số), mỗi
 * đoạn ngắn (≤16 ký tự) và tổng thể có nguyên âm như từ thật. Secret thực tế không có hình dạng
 * này — `sk-<40 ký tự random>` có đoạn dài và có chữ số, PAT base64 có chữ số, JWT/GUID có chữ số.
 * Trường hợp duy nhất lọt là secret dạng passphrase toàn chữ cái ngăn bằng gạch nối; nó vẫn được
 * lớp 2 (giá trị đã đăng ký qua `SecurityService`) che.
 */
function looksLikeKebabIdentifier(s: string): boolean {
  if (!/^[A-Za-z]+(?:[-_][A-Za-z]+)+$/.test(s)) return false
  const segments = s.split(/[-_]/)
  if (segments.some((seg) => seg.length > MAX_IDENTIFIER_SEGMENT_LEN)) return false
  const vowels = (s.match(/[aeiouAEIOU]/g) ?? []).length
  return vowels / s.length > 0.15
}

/** Redactor dùng chung cho cả tiến trình. */
export const globalRedactor = new Redactor()
