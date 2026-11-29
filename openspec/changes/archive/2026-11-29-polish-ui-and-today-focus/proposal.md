## Why

Ảnh chụp từ Electron thật (2026-11-29) cho thấy hai vấn đề. Thứ nhất, có những lỗi hiển thị nhìn thấy ngay: biểu tượng agent hiện ô vuông trống, cột Cài đặt có thanh cuộn ngang thừa, và tiêu đề phụ lẫn tiếng Anh. Thứ hai, màn **Hôm nay** — màn người dùng mở đầu tiên mỗi ngày — đặt các dòng "chưa kết nối" lên trên việc thật, và mỗi thẻ check-in có tới năm nút. Màn Hôm nay hiện chưa trả lời được nhanh câu "giờ nên làm gì".

## What Changes

**Đợt 1 — sửa lỗi và làm sạch**

- Biểu tượng agent hiển thị bằng SVG cục bộ qua `UiIcon` thay vì ký tự emoji (không phụ thuộc font emoji của hệ điều hành). Giá trị lưu trong DB và schema IPC giữ nguyên.
- Cột điều hướng Cài đặt không còn tràn ngang: nhãn dài xuống dòng thay vì đẩy ra thanh cuộn.
- Danh sách "Hội thoại gần đây" ở sidebar có trạng thái trống khi chưa có hội thoại.
- Dòng trạng thái Jira/Confluence ở chân sidebar gọn trên một dòng; câu đầy đủ chuyển vào nhãn truy cập và tooltip.
- Tiêu đề phụ các màn Mục tiêu, Hoạt động, Agent viết lại bằng tiếng Việt theo glossary trong `DESIGN.md`.

**Đợt 2 — Hôm nay lấy việc làm trung tâm**

- Nguồn **chưa cấu hình** (`not_configured`) gom thành **một** dòng gọn ở cuối bản tin, liệt kê tên từng nguồn kèm một hành động "Thiết lập kết nối". Nguồn **lỗi** (lỗi gọi, hết hạn đăng nhập, timeout) vẫn hiện riêng ở đầu bản tin với hành động khôi phục như hiện nay.
- Check-in đang chờ được đưa lên ngay dưới lời chào, phía trên bản tin. Khi tắt hoặc không có check-in nào, khối này thu về một dòng ở cuối trang.
- Thẻ check-in còn một nút chính "Thực hiện" và một nút "Nhắc lại sau" chọn thời lượng ngay trong menu (bớt một bước). "Bỏ qua" và "Không nhắc việc này nữa" vào menu "Tuỳ chọn khác". Bốn hành động và ngữ nghĩa của chúng giữ nguyên.
- Thẻ "Hội thoại gần đây" bị ẩn khi chưa có hội thoại; nút "Bắt đầu một việc mới" ở đầu trang đã làm đúng việc đó.
- Không có thay đổi phá vỡ (**BREAKING**) nào.

## Capabilities

### New Capabilities

- `ui-polish`: hiển thị biểu tượng agent offline, Cài đặt không tràn ngang, trạng thái trống của sidebar, trạng thái kết nối gọn, tiêu đề phụ đúng glossary.
- `today-focus`: thứ tự khối trên màn Hôm nay, cách gom nguồn chưa cấu hình, bố cục hành động của thẻ check-in, ẩn khối trống.

### Modified Capabilities

<!-- Không có: openspec/specs/ đang trống. Change này tôn trọng nguyên văn các yêu cầu đang có trong
     add-daily-briefing ("Thiếu một nguồn không làm hỏng bản tin") và
     add-proactive-check-ins-and-agent-activity ("Suggestion có bốn hành động an toàn"): mọi nguồn chưa
     kết nối vẫn được nêu tên kèm hành động khôi phục, và bốn hành động check-in vẫn đủ. -->

## Impact

- Renderer: `components/TodayView.tsx`, `components/briefing-ui.ts` (+ test), `components/AgentsView.tsx`, `components/AgentSelector.tsx`, `components/agent-ui.ts` (+ test), `components/UiIcon.tsx`, `components/Sidebar.tsx`, `components/GoalPanel.tsx`, `components/ActivityTimelineView.tsx`, `styles.css`.
- E2E: `tests/e2e/app.e2e.ts` — các bước bấm check-in và đọc dòng "chưa kết nối" phải đổi theo bố cục mới.
- `DESIGN.md`: mục Today ordering và Components.
- Không thêm dependency, không đổi IPC channel, schema hay dữ liệu lưu trữ.
