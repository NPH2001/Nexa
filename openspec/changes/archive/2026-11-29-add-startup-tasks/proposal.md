## Why

Người dùng muốn mỗi sáng mở Nexa là đã có sẵn những việc tổng hợp lặp lại (ví dụ: "tin tức AI nổi bật hôm qua") mà không phải gõ lại cùng một yêu cầu. Hiện Nexa không có cơ chế chạy việc tự động, và cũng không có nguồn dữ liệu internet nào ngoài các kết nối công việc (Redmine, M365, SDP).

## What Changes

- Thêm **Công việc tự động**: người dùng tạo công việc gồm tên, hướng dẫn tóm tắt và danh sách feed RSS/Atom (URL HTTPS do người dùng nhập).
- Mỗi công việc đang bật chạy **tối đa một lần mỗi ngày địa phương**, ở lần mở app đầu tiên trong ngày. Mở lại trong ngày thì hiện lại kết quả đã lưu, không chạy lại. Có nút "Chạy lại" tường minh.
- **Code** tải feed, lọc bài đăng trong **ngày hôm qua theo giờ máy**, khử trùng theo link và cắt theo trần số bài. **Model** chỉ tóm tắt danh sách bài code đưa vào, không được gọi tool.
- Một feed lỗi/timeout không làm hỏng cả công việc: kết quả nêu rõ feed nào lỗi và vì sao. Không có model thì vẫn hiện danh sách bài, chỉ thiếu đoạn tóm tắt.
- Kết quả hiện thành **thẻ trên màn Hôm nay**; bấm "Hỏi tiếp" mở một hội thoại mới có sẵn bản tóm tắt và danh sách bài làm ngữ cảnh.
- Feed URL phải qua `validateBaseUrl` (chỉ HTTPS, tôn trọng `allowedDomains` của tổ chức).
- Tính năng sau cờ `features.startupTasks`, mặc định TẮT (bề mặt sản phẩm mới, kết nối ra internet mới).

## Capabilities

### New Capabilities
- `startup-tasks`: định nghĩa, lưu trữ, điều kiện chạy (một lần/ngày lúc mở app), thu thập feed, tóm tắt, xử lý lỗi từng nguồn, hiển thị kết quả và hỏi tiếp.

### Modified Capabilities
<!-- Không có. Thẻ Hôm nay là bề mặt mới; thứ tự "check-in đứng trước bản tin" của `today-focus` giữ nguyên, thẻ công việc tự động đứng sau bản tin. -->

## Impact

- Package mới `packages/startup-tasks`: hàm thuần parse RSS/Atom, lọc theo ngày, khử trùng, trần, kiểm tra "đến lượt chạy" (+ test). Phụ thuộc mới: `fast-xml-parser`.
- `packages/local-store`: migration 17 (`startup_tasks`, `startup_task_runs`, nội dung mã hoá), repository mới.
- `packages/shared-types`: kiểu `StartupTask`, `StartupTaskRunView`, cờ `features.startupTasks`.
- Main: `startup-task-service.ts`, `startup-task-feeds.ts`, `startup-task-summary.ts`, kích hoạt sau `app.whenReady` trong `services.ts`/`index.ts`, IPC `startupTasks:*`.
- Renderer: mục Cài đặt "Công việc tự động" (editor theo danh sách), thẻ trên `TodayView.tsx`.
- Mạng: kết nối HTTPS mới tới các domain feed do người dùng nhập, đi qua `net.fetch` (proxy/CA của Windows).
