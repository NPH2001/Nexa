## Why

Một ngày làm việc của người dùng Nexa nằm phần lớn ở ba nơi Nexa chưa đọc được: **Outlook** (mail và
lịch họp), **Microsoft Teams** (chat) và **ServiceDesk Plus** on-prem (ticket được giao). Bản tin
buổi sáng vì vậy vẫn thiếu lịch họp (OPEN-QUESTIONS K1), và người dùng phải tự chuyển qua lại giữa
các ứng dụng để biết việc gì cần trả lời. Tổ chức đã có app registration trên Entra ID cho Nexa, nên
có thể dùng chính tài khoản Windows đang đăng nhập máy để vào Microsoft 365 mà không bắt người dùng
nhập thêm mật khẩu.

## What Changes

- Thêm kết nối **Microsoft 365** dùng MSAL Node + Windows broker (WAM). Nexa lấy token của tài khoản
  Entra đang đăng nhập Windows (SSO). Chỉ khi broker đòi tương tác mới hiện hộp thoại tài khoản của
  Windows. Client ID và tenant ID do tổ chức cấp, đọc từ policy. Nexa không lưu mật khẩu, và refresh
  token do broker giữ.
- Thêm kết nối **ServiceDesk Plus (on-prem)** gồm URL máy chủ, tên tài khoản (login name của
  technician) và PAT (`authtoken` của REST API v3). PAT nằm ở secure storage như các credential khác.
- Thêm **nguồn tool gọi REST trực tiếp** (không qua MCP server), implement `McpToolSource`, để
  router hiện có định tuyến được tool Outlook/Teams/SDP như Redmine/XWiki.
- Tool **đọc** trong chat: mail (tìm, đọc một mail), lịch (khoảng ngày), chat Teams (danh sách chat,
  tin nhắn của một chat), ticket SDP (tìm, đọc, danh sách ghi chú).
- Tool **ghi** trong chat, mọi lời gọi qua preview và xác nhận (ADR-0007):
  - Outlook: gửi mail mới, trả lời mail (WRITE_HIGH).
  - Teams: gửi tin vào chat 1-1 hoặc chat nhóm đã có (WRITE_HIGH).
  - SDP: thêm ghi chú (WRITE_LOW); cập nhật trạng thái, ưu tiên hoặc technician (WRITE_HIGH).
- **Bản tin buổi sáng** thêm bốn nguồn: lịch họp hôm nay, mail cần chú ý, chat Teams chưa đọc và
  ticket SDP đang mở được giao cho tôi. Mỗi nguồn có trạng thái riêng; một nguồn hỏng không bao giờ
  hiện thành "không có gì".
- Thêm cờ tính năng `outlookRead`, `outlookSend`, `teamsRead`, `teamsSend`, `sdpRead`, `sdpWrite`,
  `sdpUpdate`, và preset `m365-read`, `m365-full`, `sdp-read`, `sdp-full`.
- Nội dung mail, chat và ticket **mặc định chỉ được gửi tới provider nội bộ (LiteLLM)**, cùng một cổng
  với `commitmentContextEnabled`.
- Thêm migration mở `CHECK` của bảng `connections` cho `sdp`. Microsoft 365 không lưu hàng kết nối:
  cấu hình ở policy, trạng thái ở cache MSAL.
- **KHÔNG** có trong change này: xoá, chuyển hoặc đánh dấu mail; tạo hoặc sửa sự kiện lịch; nhắn vào
  channel Teams; tạo chat mới; tạo, xoá hoặc đóng ticket SDP; file đính kèm ở cả ba hệ thống.

## Capabilities

### New Capabilities
- `microsoft-365-auth`: đăng nhập SSO qua WAM, scope delegated, vòng đời token, trạng thái kết nối và
  hành vi trên nền tảng không phải Windows.
- `outlook-integration`: tool đọc mail/lịch, gửi và trả lời mail qua preview, tra cứu khi kết quả
  `uncertain`.
- `teams-integration`: tool đọc chat và tin nhắn, gửi tin vào chat đã có qua preview.
- `sdp-integration`: kết nối URL + tài khoản + PAT, tool đọc/ghi ticket, kiểm tra kết nối.
- `briefing-work-sources`: lịch họp, mail cần chú ý, chat Teams chưa đọc và ticket SDP trong bản tin
  buổi sáng.

### Modified Capabilities
<!-- openspec/specs/ chưa có spec gốc nào. Hành vi Atlassian/Redmine/XWiki không đổi. -->

## Impact

- **Code:**
  - Package mới `packages/microsoft-graph` (MSAL + WAM, Graph client, registry Outlook/Teams) và
    `packages/servicedesk-plus` (REST client, registry SDP).
  - `packages/shared-types`: `domain.ts`, `settings.ts`, `tools.ts`, `errors.ts`, `ipc.ts`.
  - `packages/agent-runtime`: preset selector và tín hiệu từ khoá.
  - `packages/local-store`: migration mới.
  - `packages/connection-config`: kiểm tra kết nối.
  - `packages/observability`: redactor.
  - `apps/desktop/src/main`: `services.ts`, `briefing-service.ts`, IPC đăng nhập/đăng xuất M365.
  - `apps/desktop/src/renderer`: Settings → Kết nối, `ConfirmationDialog`, `TodayView`.
- **Dependency mới:** `@azure/msal-node` và `@azure/msal-node-extensions`. Gói thứ hai là native
  module (broker WAM), phải rebuild theo Electron 43 và được đóng gói vào `electron-builder.yml`.
- **Hạ tầng:** `login.microsoftonline.com` và `graph.microsoft.com`, cùng host SDP nội bộ, phải nằm
  trong `allowedDomains` nếu policy có liệt kê. App registration phải khai redirect URI của broker
  và được consent các scope delegated ở design D3.
- **Tài liệu:** ADR mới cho nguồn tool REST trực tiếp và SSO WAM, `docs/OPEN-QUESTIONS.md` (đóng K1,
  mở các câu cho ATTT), `docs/security/threat-model.md`, `DESIGN.md`.
