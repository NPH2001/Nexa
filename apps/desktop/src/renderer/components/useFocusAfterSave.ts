import { useEffect, useState } from 'react'

/**
 * Sau khi lưu, chuyển focus tới thẻ của mục vừa ghi (openspec `list-first-editors` D4).
 *
 * Thẻ chỉ xuất hiện sau khi danh sách đọc lại xong, nên id được giữ lại và thử tìm lại mỗi khi
 * `items` (danh sách đang hiển thị) đổi. Phần tử cần `tabIndex={-1}` để nhận focus.
 */
export function useFocusAfterSave(items: readonly unknown[]): (domId: string) => void {
  const [pending, setPending] = useState<string | null>(null)
  useEffect(() => {
    if (pending === null) return
    const element = document.getElementById(pending)
    if (element === null) return
    element.scrollIntoView({ block: 'center' })
    element.focus()
    setPending(null)
  }, [pending, items])
  return setPending
}
