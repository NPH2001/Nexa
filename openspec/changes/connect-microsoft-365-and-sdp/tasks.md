## 1. Nền chung: kiểu dữ liệu, lưu trữ, nguồn tool REST

- [x] 1.1 Thêm `sdp` vào `CONNECTION_TYPES`; `requiresUsername('sdp') = true`; test. Microsoft 365 không phải một kết nối trong bảng (D10)
- [x] 1.2 Thêm `outlook | teams | sdp` vào `MCP_TARGET_SYSTEMS` và `ToolPreview.targetSystem`; `ConfirmationDialog` hiện đúng tên hệ thống
- [x] 1.3 Thêm cờ `outlookRead`, `outlookSend` (mặc định tắt), `teamsRead`, `teamsSend` (mặc định tắt), `sdpRead`, `sdpWrite`, `sdpUpdate`, kèm JSDoc tham chiếu D5/Q1
- [x] 1.4 Thêm preset `m365-read`, `m365-full`, `sdp-read`, `sdp-full`; mở rộng `all-read`/`all`; tín hiệu từ khoá trong `detectSignals`; test preset `all` phủ trọn cờ
- [x] 1.5 Thêm mã lỗi `SDP_CONFIG_REQUIRED`, `M365_AUTH_REQUIRED`, `TEAMS_CHAT_MEMBERS_CHANGED`, `M365_NOT_CONFIGURED`, `M365_CONSENT_REQUIRED`, `M365_POLICY_BLOCKED`, `M365_UNSUPPORTED_PLATFORM`, `SDP_AUTH_FAILED`, `SDP_ACCOUNT_NOT_FOUND` kèm thông điệp tiếng Việt
- [x] 1.6 Migration v15 dựng lại bảng `connections`, mở `CHECK` cho `'sdp'`; test migrate từ bản trước giữ nguyên dữ liệu
- [x] 1.7 Viết `DirectToolSource` (implement `McpToolSource`, nhận registry + executor inject); test với router: định tuyến, cô lập lỗi, ẩn tool khi chưa xác thực
- [x] 1.8 Lọc tool `outlook_*`/`teams_*`/`sdp_*` khỏi khối `tools` khi provider là provider ngoài (D9); test

## 2. Package `@nexa/servicedesk-plus`

- [ ] 2.1 Probe máy chủ SDP thật (URL + PAT do người dùng cung cấp ngoài repo): xác nhận dạng `input_data`, field request/note, cách tra technician theo `login_name`, endpoint "tôi là ai" nếu có (Q3); lưu schema mẫu đã bỏ dữ liệu thật vào fixture
- [x] 2.2 REST client: `net.fetch` inject được, chỉ HTTPS, không follow redirect sang host khác, header `authtoken` + `Accept` v3; phân loại lỗi 401/4002 → `SDP_AUTH_FAILED`, 403 → lỗi quyền tool
- [x] 2.3 Tool READ `sdp_search_requests`, `sdp_get_request`, `sdp_list_request_notes` với zod lỏng (`passthrough`) và `summarizeResult` cắt độ dài
- [x] 2.4 `sdp_add_request_note` (WRITE_LOW, `show_to_requester` mặc định false): preview + `lookupResult`
- [x] 2.5 `sdp_update_request` (WRITE_HIGH, chỉ status/priority/technician): preview diff qua `get_request`, chịu được khi đọc thất bại
- [x] 2.6 Kiểm tra kết nối trong `connection-config`: tra technician theo login name, trả tên hiển thị; `SDP_ACCOUNT_NOT_FOUND` khi không có
- [x] 2.7 Redactor che header `authtoken`; test bằng PAT giả không lọt vào log

## 3. Xác thực Microsoft 365

- [x] 3.1 Thêm `@azure/msal-node`, `@azure/msal-node-extensions`; cấu hình rebuild native module cho Electron 43 và đóng gói trong `electron-builder.yml`
- [x] 3.2 Thêm `microsoft365.clientId`/`tenantId` vào schema policy; thiếu thì `not_configured`
- [x] 3.3 Interface `TokenProvider` + implementation WAM: silent với tài khoản OS → interactive với `windowHandle` chỉ khi người dùng bấm; scope theo cờ (D3); persist cache MSAL qua `SecureStorageBackend`
- [x] 3.4 Ánh xạ lỗi `InteractionRequiredAuthError` → `unauthenticated`, `AADSTS65001` → `M365_CONSENT_REQUIRED`, `AADSTS53xxx` → `M365_POLICY_BLOCKED`; nền tảng không phải Windows → `M365_UNSUPPORTED_PLATFORM`
- [x] 3.5 IPC `m365:connect`, `m365:disconnect`, `m365:status` (không trả token); test IPC validate input và không lộ token
- [x] 3.6 Settings → Kết nối: mục Microsoft 365 (trạng thái, tài khoản, Kết nối/Ngắt kết nối, ghi chú "không đăng xuất Windows/Office") và mục ServiceDesk Plus (URL, tên tài khoản, PAT, Kiểm tra kết nối); đủ trạng thái loading/lỗi/disabled
- [ ] 3.7 E2E `windows-secure-storage`: nạp được broker plugin trên Windows
      - 2026-11-29: đã thêm test `nạp được broker plugin WAM cho Microsoft 365` (poll `m365:status` tới `not_configured`; nạp hỏng sẽ ra `unsupported_platform`). Bỏ qua trên Linux; **chờ lần chạy đầu trên job CI `verify-windows`** rồi mới đánh dấu xong.

## 4. Package `@nexa/microsoft-graph`: đọc

- [x] 4.1 Graph client: host cố định, không redirect, `$select`, `Prefer` text body + timezone, `Retry-After` một lần cho READ; test bằng mock server cục bộ
- [x] 4.2 `outlook_search_messages`, `outlook_get_message` (cắt nội dung, không HTML), `outlook_list_events`
- [x] 4.3 `teams_list_chats`, `teams_list_chat_messages` (chỉ chat 1-1/nhóm, HTML → text)
- [x] 4.4 Test registry: không có tool xoá/chuyển/channel/đính kèm; tool lạ trả `TOOL_NOT_ALLOWED` mà không gọi mạng

## 5. Bản tin buổi sáng

- [x] 5.1 Thêm `calendar | mail | teams | sdp` vào `BriefingSourceName`; thêm khối `agenda` vào view bản tin (shared-types + IPC)
- [x] 5.2 `briefing-calendar.ts`, `briefing-mail.ts`, `briefing-teams.ts`, `briefing-sdp.ts` theo mẫu `briefing-redmine.ts`: truy vấn cố định, không ném, trần số mục + `truncatedCount`
- [x] 5.3 `briefing-service.ts`: chạy các nguồn song song, timeout riêng; SDP đi vào `buildBriefing` như issue; tóm tắt bản tin nhận tiêu đề mới qua cổng provider nội bộ
- [x] 5.4 `TodayView`: khối lịch họp, mục mail/Teams (không nội dung, mở `webLink` sau khi kiểm host), trạng thái từng nguồn; nhãn "chưa gồm lịch họp" chỉ còn khi nguồn lịch lỗi hoặc chưa cấu hình
- [x] 5.5 Test: Graph timeout không chặn SDP/cam kết; nguồn hỏng không hiện thành "không có gì"; >20 mục hiện số còn lại

## 6. Ghi Outlook và Teams

- [x] 6.1 `outlook_send_mail`, `outlook_reply_message` (WRITE_HIGH): preview đủ người nhận, đánh dấu ngoài tổ chức, toàn văn nội dung; không tự thử lại; `lookupResult` qua Sent Items
- [x] 6.2 `teams_send_chat_message` (WRITE_HIGH): `prepareWrite` chốt thành viên chat, text thuần, từ chối khi thành viên đổi; `lookupResult` theo tin của tôi sau `startedAt`
- [x] 6.3 Test: payload bị đổi sau approval trả `TOOL_PAYLOAD_MISMATCH`; cờ gửi tắt thì tool không có trong `tools`

## 7. Tài liệu và kiểm tra cuối

- [x] 7.1 ADR mới: nguồn tool REST trực tiếp (`DirectToolSource`) và SSO qua WAM
- [x] 7.2 `docs/OPEN-QUESTIONS.md`: đóng K1, thêm Q1–Q4; `docs/security/threat-model.md`: Graph token, PAT SDP, prompt injection từ mail/chat
- [x] 7.3 `DESIGN.md` (khối lịch họp, mục Kết nối mới) và `docs/RUNBOOK.md` (cấu hình policy, allowedDomains, lỗi AADSTS thường gặp)
- [x] 7.5 Request SDP/Graph đi qua session riêng (`main-fetch.ts`) thay vì `net.fetch` của `defaultSession` — trước đó mọi request bị bộ lọc renderer huỷ (`ERR_BLOCKED_BY_CLIENT`); có unit test, E2E 42/42
- [ ] 7.4 `pnpm verify` sạch; chạy thử trên Windows thật với tài khoản tổ chức và máy chủ SDP thật
      - 2026-11-29: `pnpm verify` sạch (116 file / 1666 test). Còn phần chạy thử trên Windows thật — cần tài khoản tổ chức, app registration (Q4) và SDP thật.
