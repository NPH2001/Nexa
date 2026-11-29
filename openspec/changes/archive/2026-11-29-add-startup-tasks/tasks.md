## 1. Kiểu dùng chung và cờ

- [x] 1.1 `shared-types/settings.ts`: thêm `features.startupTasks` (mặc định `false`), cập nhật test mặc định
- [x] 1.2 `shared-types`: kiểu `StartupTask`, `StartupTaskRun` (status `ok | partial | failed`, `dataDate`, `summary | null`, `entries`, `feedErrors`, `truncatedCount`), `StartupTaskView` (+ `running`), `StartupTaskSaveResult` và schema zod validate tên/hướng dẫn/số URL

## 2. Package thuần `packages/startup-tasks`

- [x] 2.1 Khởi tạo package, thêm phụ thuộc `fast-xml-parser`, nối vào `tsconfig`/workspace
- [x] 2.2 `parseFeed`: RSS 2.0 (`pubDate`, `dc:date`) và Atom (`published`/`updated`, `link[rel=alternate]`), bỏ HTML khỏi mô tả, ném lỗi `invalid_feed` khi XML hỏng; test bằng fixture
- [x] 2.3 `selectEntries`: lọc ngày hôm qua theo giờ máy, bỏ bài không có ngày, khử trùng link (bỏ `utm_*`, fragment), sắp mới nhất trước, trần 40 + `truncatedCount`; test ranh giới 23:50/00:10 và múi giờ
- [x] 2.4 `isDue(lastRun, now)`: chưa chạy / khác ngày / hôm nay `failed`; test

## 3. Lưu trữ

- [x] 3.1 Migration 17: bảng `startup_tasks`, `startup_task_runs` (CASCADE), test up/down
- [x] 3.2 `StartupTaskRepository`: CRUD theo `profile_id`, trần 5 công việc, mã hoá payload, UPSERT run, đọc run mới nhất; test không lộ plaintext trong DB và từ chối profile khác

## 4. Main process

- [x] 4.1 `startup-task-feeds.ts`: tải feed qua `FetchLike` inject được, `validateBaseUrl` cả URL gốc lẫn URL sau redirect, timeout 15s, trần 2 MB, chuẩn hoá mã lỗi; test với fetch giả
- [x] 4.2 `startup-task-summary.ts`: dựng prompt (system cố định → khối hướng dẫn người dùng → khối dữ liệu bài), gọi `complete` không tool, cắt đầu ra; không có bài thì không gọi; test prompt và trường hợp model lỗi
- [x] 4.3 `startup-task-service.ts`: `runDueTasks`, `runNow(id)` có khoá theo id, tính status `ok/partial/failed/empty`, lưu run, phát event `startupTasks:changed`, log chỉ số liệu (không URL đầy đủ/tiêu đề/tóm tắt); test
- [x] 4.4 `followUp(taskId)`: dựng tin nhắn mở đầu từ run đã lưu, tạo hội thoại, trả id; test
- [x] 4.5 IPC `startupTask:list|save|delete|setEnabled|runNow|followUp` (`list` đã kèm kết quả mới nhất nên bỏ `latestRuns`), từ chối khi cờ tắt; cập nhật `ipc.test.ts` và `bridge.ts`
- [x] 4.6 Nối vào `services.ts`/`index.ts`: gọi `runDueTasks()` một lần sau khi cửa sổ chính hiện, chỉ khi cờ bật; test khởi động không gọi khi cờ tắt

- [x] 4.7 Fetch feed qua session riêng của main (`nexa-main-fetch`): `net.fetch` mặc định bị bộ lọc renderer trên `defaultSession` huỷ (phát hiện ở E2E)

## 5. Giao diện

- [x] 5.1 Cài đặt → mục "Công việc tự động" (ẩn khi cờ tắt): editor theo `list-first-editors`, báo lỗi theo từng URL, nút "Chạy thử"
- [x] 5.2 `startup-task-ui.ts` (logic hiển thị thuần, có test) + `StartupTaskCard` trên `TodayView.tsx` sau bản tin: trạng thái, ngày dữ liệu, tóm tắt (`MarkdownText`), danh sách bài mở link ngoài, lỗi feed, nút "Chạy lại" và "Hỏi tiếp"

## 6. Kiểm chứng

- [x] 6.1 E2E với mock feed server: mở app lần đầu → thẻ có kết quả; mở lại cùng ngày → không request feed; một feed lỗi → `partial`
- [x] 6.2 `pnpm verify` xanh (129 file, 1765 test); toàn bộ E2E 42/42
- [ ] 6.3 Chạy thử thật với 2–3 feed tin AI qua proxy công ty
