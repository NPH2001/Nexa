/**
 * Quy tắc mở/đóng form tạo-sửa trên các màn "danh sách trước" (openspec `list-first-editors`):
 * Mục tiêu, Agent, Nexa nhớ. Thuần, không DOM, để test được.
 */
export interface EditorDisclosureInput {
  /** Người dùng đã bấm nút mở form ở đầu trang. */
  readonly requested: boolean
  /** Đang sửa một mục. */
  readonly editing: boolean
  /** Danh sách ĐANG DÙNG trống (mục lưu trữ/hoàn thành không tính — nơi gọi tự lọc). */
  readonly listEmpty: boolean
  readonly loading: boolean
}

/** Form có đang mở không. Danh sách trống thì tạo mới là việc duy nhất có nghĩa, nên mở sẵn. */
export function editorOpen(input: EditorDisclosureInput): boolean {
  return input.editing || input.requested || (!input.loading && input.listEmpty)
}

/**
 * Có hiện nút mở/đóng form ở đầu trang không. Danh sách trống thì form luôn mở, nên một nút đóng
 * mà bấm xong form tự mở lại là vô nghĩa. Lúc đang tải cũng chưa biết, nên chưa hiện.
 */
export function showEditorToggle(
  input: Pick<EditorDisclosureInput, 'listEmpty' | 'loading'>,
): boolean {
  return !input.loading && !input.listEmpty
}
