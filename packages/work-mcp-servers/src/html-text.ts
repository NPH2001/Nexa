/**
 * Chuyển HTML do hệ thống ngoài trả về (mail, tin Teams, mô tả ticket) thành text thuần.
 *
 * Không phải trình phân tích HTML đầy đủ, và không cần là: kết quả chỉ đi vào context model hoặc
 * hiện dạng text trong renderer — không bao giờ được render như HTML. Mục tiêu là bỏ thẻ, script,
 * style và giải mã các entity thường gặp, để model đọc được nội dung mà không tốn token cho markup.
 */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
      const lower = entity.toLowerCase()
      if (lower.startsWith('#x')) return safeCodePoint(Number.parseInt(lower.slice(2), 16), match)
      if (lower.startsWith('#')) return safeCodePoint(Number.parseInt(lower.slice(1), 10), match)
      return NAMED_ENTITIES[lower] ?? match
    })
    .replace(/[ \t\f\v\xa0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function safeCodePoint(code: number, fallback: string): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff
    ? String.fromCodePoint(code)
    : fallback
}

/** Cắt text dài cho context model, kèm dấu hiệu đã cắt để model không coi phần đầu là toàn bộ. */
export function clipText(text: string, max: number): string {
  return text.length <= max
    ? text
    : `${text.slice(0, max)}…(đã cắt, còn ${String(text.length - max)} ký tự)`
}
