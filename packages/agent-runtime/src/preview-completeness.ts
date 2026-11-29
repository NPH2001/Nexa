import type { PreviewField, ToolPreview } from '@nexa/shared-types'

/** Ngưỡng hiển thị của một trường được thêm tự động; bản đầy đủ mở rộng được (`fullValue`). */
const MAX_FIELD_CHARS = 500

/**
 * Lưới an toàn cho "Mục 4: dữ liệu sẽ được gửi" (phản biện trục 5, T1).
 *
 * Preview viết tay của từng tool chỉ hiện những gì người viết nghĩ tới; 12 tool Atlassian từng gửi
 * đi trường mà hộp thoại xác nhận không hiện. Hàm này thêm vào cuối preview mọi trường cấp đầu của
 * payload có ít nhất một giá trị chuỗi không xuất hiện ở đâu trong preview — tool mới không thể quên.
 *
 * Chỉ xét chuỗi: số và boolean quá ngắn để dò bằng văn bản (`7` có mặt khắp nơi). Không sửa payload
 * và không đụng `payloadHash` — chỉ thêm thứ để người dùng đọc.
 */
export function withUnshownFields(
  preview: ToolPreview,
  payload: Readonly<Record<string, unknown>>,
): ToolPreview {
  const shown = JSON.stringify(preview)
  const extra: PreviewField[] = []
  for (const [key, value] of Object.entries(payload)) {
    const strings = stringLeaves(value).filter((s) => s.trim() !== '')
    if (strings.every((s) => shown.includes(JSON.stringify(s).slice(1, -1)))) continue
    extra.push(field(key, value))
  }
  if (extra.length === 0) return preview
  return { ...preview, payloadFields: [...preview.payloadFields, ...extra] }
}

function stringLeaves(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringLeaves)
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [k, ...stringLeaves(v)])
  }
  return []
}

function field(key: string, value: unknown): PreviewField {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  const label = `Khác · ${key}`
  if (text.length <= MAX_FIELD_CHARS) return { label, value: text }
  return { label, value: `${text.slice(0, MAX_FIELD_CHARS)}…`, truncated: true, fullValue: text }
}
