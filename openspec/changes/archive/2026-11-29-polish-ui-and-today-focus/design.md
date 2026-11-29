## Context

Ảnh chụp ngày 2026-11-29 (bằng `NEXA_CAPTURE_VISUALS`, chạy Electron thật) ghi nhận:

- `AGENT_ICONS` trong `shared-types/domain.ts` là emoji, được đặt thẳng vào nút và tên agent. Trên máy không có font emoji thì hiện ô vuông trống. App không được tải font từ mạng (CSP, chạy offline).
- `.settings-nav` rộng 220px. `.tab` có `white-space: nowrap` nên "Dữ liệu & quyền riêng tư" tràn ra và sinh thanh cuộn ngang.
- Sidebar không có nhánh trống cho danh sách hội thoại khi không tìm kiếm.
- `McpBadge` hiện câu dài ("Jira/Confluence sẵn sàng (6 công cụ)") nên bị xuống dòng.
- Tiêu đề phụ "Continuity có chủ đích", "Dấu vết tác tử", "Tuỳ biến có kiểm soát" lẫn tiếng Anh hoặc khó hiểu.
- `TodayView` sắp theo thứ tự: hero → bản tin (dòng báo nguồn nằm trước mọi nhóm việc) → lưới gồm Hội thoại gần đây, Check-in, Mục tiêu, Nexa đang nhớ. Thẻ check-in có Thực hiện, một select thời lượng kèm nút Nhắc lại sau, Bỏ qua và Không nhắc việc này nữa.

Hai yêu cầu đang có phải giữ nguyên văn:

- `add-daily-briefing`: mỗi nguồn không lấy được phải được nói rõ, kèm lý do và hành động khôi phục, và không được trình bày như "không có việc".
- `add-proactive-check-ins-and-agent-activity`: bốn hành động Thực hiện, Nhắc lại sau (1 giờ / 1 ngày / 1 tuần), Bỏ qua, Không nhắc nữa.

## Goals / Non-Goals

**Goals:**

- Sửa các lỗi hiển thị nhìn thấy được mà không đụng tới dữ liệu hay IPC.
- Mở Hôm nay ra là thấy việc cần làm trước tiên. Thông tin thiết lập lùi xuống cuối, còn lỗi thật vẫn nằm trên cùng.
- Giảm số nút hiện cùng lúc trên mỗi thẻ check-in mà không bỏ hành động nào.

**Non-Goals:**

- Không đổi giá trị `AGENT_ICONS` đã lưu, schema zod hay migration.
- Không làm lại Mục tiêu, Hoạt động, Agent theo hướng "danh sách trước, form sau" (thuộc đợt 3–4).
- Không thêm thành phần menu/popover dùng chung, không thêm dependency, không thêm token mới.
- Không thêm "việc nổi bật" tách riêng khỏi bản tin. Làm vậy sẽ lặp một mục hai lần, trái với hợp đồng "mỗi cam kết xuất hiện một lần" của Today/case navigation.

## Decisions

### D1. Biểu tượng agent: giữ emoji làm khoá lưu trữ, hiển thị bằng SVG

Thêm `AGENT_ICON_VIEW: Record<AgentIcon, { icon: UiIconName; label: string }>` vào `agent-ui.ts`. Hai nơi hiển thị là `AgentsView` (bộ chọn và danh sách) và `AgentSelector` render `<UiIcon>`. Bộ chọn dùng `label` làm `aria-label`. Các SVG còn thiếu được thêm vào `UiIcon.tsx` với cùng nét vẽ và cỡ như icon đang có.

- _Phương án loại_: đổi `AGENT_ICONS` thành tên icon. Cách này cần migration dữ liệu agent đã lưu và đổi schema IPC, tức là rủi ro lớn hơn nhiều so với lợi ích mang lại.
- `Record` bắt TypeScript báo lỗi nếu sau này thêm một emoji mà quên ánh xạ.

### D2. Cài đặt: cho nhãn xuống dòng

`.settings-nav .tab` dùng `white-space: normal`, `.settings-nav` dùng `overflow-x: hidden`. Giữ nguyên độ rộng 220px để không đẩy nội dung bên phải. Dưới 760px, khi danh sách nằm ngang, vẫn giữ `nowrap` như hiện tại vì ở đó cuộn ngang là có chủ đích.

### D3. Sidebar trống và trạng thái kết nối

- Khi không tìm kiếm và `conversations.length === 0`: hiện `<p className="muted small">Chưa có hội thoại nào.</p>`. Không thêm nút, vì "Hội thoại mới" nằm ngay phía trên.
- `McpBadge`: hiện nhãn ngắn ("Jira/Confluence", kèm số công cụ khi sẵn sàng). Câu đầy đủ đặt vào `title` và `aria-label`, và mã lỗi (nếu có) nối vào `title`. Ý nghĩa vẫn nằm ở chữ, không chỉ ở màu chấm, theo mục Accessibility trong DESIGN.md.

### D4. Tiêu đề phụ

| Màn       | Cũ                     | Mới                 |
| --------- | ---------------------- | ------------------- |
| Mục tiêu  | Continuity có chủ đích | Việc bạn đã cam kết |
| Hoạt động | Dấu vết tác tử         | Nexa đã làm gì      |
| Agent     | Tuỳ biến có kiểm soát  | Trợ lý theo vai trò |

### D5. Tách dòng báo nguồn bản tin thành "lỗi" và "chưa thiết lập"

Thêm hàm thuần `partitionBriefingNotices(rows)` vào `briefing-ui.ts`, trả về `{ problems, unconfigured }`:

- `unconfigured`: những dòng có `status === 'not_configured'`, trừ nguồn `commitment`.
- `problems`: mọi dòng còn lại, giữ nguyên thứ tự.

Thêm `unconfiguredSummary(rows)`, trả về câu "Chưa kết nối Redmine, ServiceDesk Plus và Microsoft 365 nên bản tin chưa có việc từ các nguồn này." (tên nối bằng dấu phẩy và "và"), hoặc `null` khi danh sách trống. Tên lấy từ chỗ `briefingSourceNotices` đang đặt tên nguồn để không có hai bảng tên.

Trong `TodayView`, `problems` render như hiện tại, ở đầu bản tin, có Thử lại và mở Cài đặt. `unconfigured` render thành **một** dòng `muted small` ở cuối khối bản tin, kèm nút link "Thiết lập kết nối" gọi `onOpenSettings`. Hiện nay nút "Kết nối Redmine" và "Mở Cài đặt kết nối" cũng gọi cùng handler, nên gộp lại không mất chức năng.

Cách này vẫn thoả yêu cầu bản tin: từng nguồn được nêu tên, có lý do ("chưa kết nối") và hành động khôi phục. Câu trống "Không có việc nào đến hạn theo các nguồn đã kết nối" giữ nguyên chữ "đã kết nối".

### D6. Thứ tự khối trên Hôm nay

1. Hero (giữ nguyên).
2. **Check-in đang chờ**: chỉ hiện ở vị trí này khi đã bật và có ít nhất một check-in (kể cả lúc đang tải lại, để khối không nhảy chỗ), hoặc khi tải lỗi. Lần tải đầu, lúc chưa biết bật hay tắt, khối nằm ở dạng thu gọn: nhắc việc mặc định tắt, nên đặt nó ở trên sẽ làm trang giật xuống với đa số người dùng.
3. Bản tin.
4. Hội thoại gần đây: ẩn khi danh sách trống.
5. Lưới gồm Mục tiêu và Nexa đang nhớ.
6. **Dòng nhắc việc thu gọn**: khi nhắc việc đang tắt, hoặc bật nhưng không có check-in. Một dòng chữ kèm nút (Bật nhắc việc / Mở Mục tiêu).

Vị trí của khối check-in được quyết định trong hàm thuần `checkInPlacement` (`today-ui.ts`) để test được mà không cần DOM. Ẩn thẻ hội thoại chỉ là một điều kiện `length > 0`, không cần hàm riêng.

Câu giải thích "Chỉ nhắc khi Nexa đang mở…" (DESIGN.md, Background boundary) được giữ nguyên chữ, nằm dưới danh sách check-in và trong dòng thu gọn khi đang tắt.

### D7. Hành động trên thẻ check-in: mở rộng tại chỗ, không dùng popover

- Hàng chính gồm `Thực hiện` (primary), `Nhắc lại sau` và `Tuỳ chọn khác`, mỗi nút có `aria-expanded` và `aria-controls`.
- Bấm `Nhắc lại sau` mở một hàng ba nút `1 giờ`, `1 ngày`, `1 tuần`, mỗi nút gọi thẳng `respondToCheckIn(s, 'snoozed', minutes)`. Select và state `snoozeMinutesById` bị bỏ.
- Bấm `Tuỳ chọn khác` mở hàng gồm `Mở hồ sơ liên quan` (khi có), `Bỏ qua` và `Không nhắc việc này nữa`.
- Mỗi thẻ chỉ mở một hàng tại một thời điểm. `Escape` đóng hàng và trả focus về nút đã mở nó.
- _Phương án loại_: popover hoặc menu nổi. Cách đó phải tự lo định vị, bẫy focus và click ra ngoài, trong khi repo chưa có thành phần nào như vậy. Mở rộng tại chỗ đơn giản hơn và bàn phím dùng được ngay.

## Risks / Trade-offs

- [E2E đang bấm theo nhãn cũ ("Nhắc lại sau" + select)] → cập nhật các bước trong `app.e2e.ts`, giữ nguyên các khẳng định về kết quả (trạng thái suggestion, timeline).
- [Người dùng không thấy "Bỏ qua" nếu không mở "Tuỳ chọn khác"] → chấp nhận được: "Thực hiện" và "Nhắc lại sau" là hai đường phổ biến, còn "Bỏ qua" chỉ cách một lần bấm và tới được bằng Tab.
- [Đưa check-in lên trên bản tin có thể đẩy bản tin xuống khi có nhiều check-in] → thẻ check-in gọn hơn nhiều sau D7 (một hàng nút thay vì ba). Nếu ảnh chụp vẫn cho thấy quá dài, giới hạn hiển thị 3 thẻ đầu kèm nút "Xem thêm" là việc của change sau, không làm trước.
- [Hai E2E đang fail sẵn trên nhánh (app.e2e.ts:1067, :1646)] → sửa trước khi bắt đầu để có nền xanh. Lỗi :1067 nằm đúng vùng dòng báo nguồn mà change này chạm tới.
