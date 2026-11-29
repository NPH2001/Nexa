## 0. Nền xanh

- [x] 0.1 Sửa hai E2E đang fail: `app.e2e.ts:1067` (bản tin khi chưa có Redmine) và `app.e2e.ts:1646` (phím mũi tên Cài đặt + theme sau khi mở lại); `pnpm test:e2e` xanh trước khi đổi giao diện

## 1. Biểu tượng agent (D1)

- [x] 1.1 Thêm các SVG còn thiếu vào `UiIcon.tsx` theo cùng nét và cỡ
- [x] 1.2 `AGENT_ICON_VIEW` trong `agent-ui.ts`; test: đủ mọi giá trị `AGENT_ICONS`, nhãn không rỗng, không trùng hình
- [x] 1.3 `AgentsView` (bộ chọn + danh sách) và `AgentSelector` render `UiIcon`, bộ chọn có `aria-label`

## 2. Làm sạch giao diện (D2–D4)

- [x] 2.1 `.settings-nav` không tràn ngang ở ≥760px, giữ hành vi cuộn ngang dưới 760px
- [x] 2.2 Sidebar: câu "Chưa có hội thoại nào." khi không tìm kiếm và danh sách trống
- [x] 2.3 `McpBadge`: nhãn ngắn một dòng, câu đầy đủ ở `aria-label`/`title`; tách nhãn ra hàm thuần có test
- [x] 2.4 Đổi tiêu đề phụ Mục tiêu / Hoạt động / Agent theo bảng D4

## 3. Bản tin: lỗi trước, chưa thiết lập sau (D5)

- [x] 3.1 `partitionBriefingNotices` và `unconfiguredSummary` trong `briefing-ui.ts`; test: chỉ `not_configured` vào nhóm gom, `commitment` không bao giờ vào, giữ thứ tự, nối tên bằng "và", `null` khi trống, M365 đã gộp vẫn ra một tên
- [x] 3.2 `TodayView`: dòng lỗi ở đầu bản tin như cũ; một dòng gom + "Thiết lập kết nối" ở cuối bản tin

## 4. Thứ tự Hôm nay và thẻ check-in (D6–D7)

- [x] 4.1 `checkInPlacement` thuần (bật/tắt, đang tải, lỗi, số check-in); test cho từng nhánh của spec `today-focus`
- [x] 4.2 `TodayView` render theo thứ tự đó; ẩn thẻ hội thoại khi trống; dòng nhắc việc thu gọn ở cuối giữ câu "Chỉ nhắc khi Nexa đang mở…"
- [x] 4.3 Thẻ check-in: Thực hiện / Nhắc lại sau / Tuỳ chọn khác với `aria-expanded`, một phần mở rộng mỗi lúc, Escape đóng và trả focus; bỏ select và `snoozeMinutesById`
- [x] 4.4 CSS cho hàng mở rộng và dòng thu gọn chỉ dùng token sẵn có; kiểm tra ở 620px và chủ đề tối

## 5. Kiểm chứng và tài liệu

- [x] 5.1 Cập nhật E2E: các bước bấm check-in (hẹn lại hai lần bấm, bỏ qua qua "Tuỳ chọn khác", Escape trả focus), dòng gom nguồn chưa kết nối, sidebar trống
- [x] 5.2 Chụp lại ảnh Hôm nay, check-in, Agent, Cài đặt ở 1280×860 và 620px, sáng và tối, bằng `NEXA_CAPTURE_VISUALS`; so với ảnh trước
- [x] 5.3 Cập nhật `DESIGN.md`: Today ordering, check-in controls, biểu tượng agent, McpBadge
- [x] 5.4 `pnpm verify` và `pnpm test:e2e` xanh
