/**
 * Giữ ranh giới commit của thao tác không hoàn tác tách khỏi bước đọc lại dữ liệu.
 * Refresh thất bại không được biến một mutation đã commit thành thông báo "thất bại".
 */
export async function commitThenRefresh<T>(options: {
  commit: () => Promise<T>
  /** Nhận kết quả của `commit` (ví dụ bản ghi vừa tạo) để nơi gọi biết đã ghi đúng cái gì. */
  onCommitted: (result: T) => void
  refresh: () => Promise<unknown>
  onRefreshError: (error: unknown) => void
}): Promise<void> {
  const result = await options.commit()
  options.onCommitted(result)
  try {
    await options.refresh()
  } catch (error) {
    options.onRefreshError(error)
  }
}
