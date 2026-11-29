## Context

Hiện trạng liên quan:
- `AgentRuntime` gọi tool qua `McpToolRouter`. Router gom nhiều `McpToolSource`
  (`packages/shared-types/src/tools.ts:274`) và giữ map `toolName → source`, ném lỗi khi trùng tên
  (ADR-0010). Mọi source hiện có đều là MCP server: Atlassian (stdio hoặc HTTP) và Redmine/XWiki
  (`RemoteMcpServer`).
- Microsoft Graph và ServiceDesk Plus **không có MCP server** trong hạ tầng tổ chức. Chúng là REST API.
- `ToolDefinition` là định nghĩa viết tay: zod schema, `riskLevel`, `requiredFeature`,
  `prepareWrite`, `buildPreview`, `lookupResult`, `summarizeResult`. Nguyên tắc §11.3 "tool không
  có định nghĩa thì không được gọi" vẫn giữ.
- Credential nằm ở `SecureStorageBackend`. Trên Windows đó là `safeStorage`/DPAPI gắn với tài khoản
  người dùng.
- Bản tin (`briefing-service.ts`) có hai nguồn `commitment | redmine`. Mỗi nguồn có
  `BriefingSourceStatusName` riêng. `packages/daily-briefing` chỉ biết "mục có hạn", không biết
  "sự kiện có giờ bắt đầu".
- Mục tiêu triển khai là Windows. Dev và CI chạy cả Linux (WSL).

Ràng buộc: §8.2 secret chỉ ở secure storage; §10.2 mọi thao tác ghi qua preview và xác nhận có thời
hạn; ADR-0007 approval ràng buộc với payload; ADR-0008 transport HTTP (chỉ HTTPS, không follow
redirect, không log header); renderer không có mạng hay secret.

## Goals / Non-Goals

**Goals:**
- Người dùng vào Microsoft 365 bằng tài khoản Windows đang đăng nhập. Trường hợp thường gặp không
  cần nhập gì.
- Outlook, Teams và SDP dùng được trong chat với cùng mức an toàn như Jira/Redmine: định nghĩa viết
  tay, preview, xác nhận, xử lý `uncertain`.
- Bản tin có lịch họp hôm nay (đóng K1), mail/chat cần chú ý và ticket SDP.
- Một nguồn hỏng không kéo nguồn khác hỏng theo, ở cả router lẫn bản tin.

**Non-Goals:**
- Exchange on-prem/EWS, Outlook COM và tài khoản Microsoft cá nhân (MSA).
- Channel Teams (đọc lẫn ghi), tạo chat mới, meeting chat, presence.
- Xoá/chuyển/flag mail; tạo/sửa/huỷ sự kiện; file đính kèm.
- Tạo, đóng hoặc xoá ticket SDP; task, change, problem của SDP; SDP Cloud (Zoho OAuth).
- Đồng bộ hay cache nội dung mail/chat/ticket xuống SQLite. Mọi thứ đọc trực tiếp, sống trong bộ nhớ.
- Chạy nền khi Nexa đã đóng.

## Decisions

### D1. Nguồn tool REST trực tiếp: `DirectToolSource`

Thêm một implementation `McpToolSource` thứ ba, không nói MCP. Nó nhận một registry
`ToolDefinition[]` và một `executor(definition, args) → McpToolCallOutcome` do từng package cung
cấp (Graph, SDP). Router và `AgentRuntime` không đổi.

- `mcpToolName` của tool REST đặt bằng `name`. Không đổi tên field trong change này, vì đổi tên kéo
  theo mọi registry hiện có mà không thêm hành vi.
- "Server công bố" (`availableTools` = registry ∧ cờ ∧ server công bố) được thay bằng "kết nối đã
  xác thực". REST không có `tools/list`, và danh mục do Nexa quyết định.
- Executor trả `McpToolCallOutcome` cùng kiểu với MCP, nên phân loại lỗi, `uncertain` và
  `summarizeResult` đi chung đường.

*Phương án bị loại:* tự dựng một MCP server cục bộ (stdio) bọc Graph/SDP. Cách này thêm một tiến
trình, một lớp tuần tự hoá và một chỗ giữ token, chỉ để rồi nói chuyện lại bằng chính interface
`McpToolSource` mà ta implement thẳng được. Trái KISS.

### D2. Xác thực Microsoft 365: MSAL Node + WAM

- `PublicClientApplication` của `@azure/msal-node`, cùng `NativeBrokerPlugin` của
  `@azure/msal-node-extensions`. Authority là `https://login.microsoftonline.com/<tenantId>`.
- `clientId` và `tenantId` lấy từ **policy tổ chức** (`policy.json`), không cho người dùng nhập.
  Đây là cấu hình của tổ chức, không phải của từng người. Policy thiếu thì kết nối hiện
  `not_configured` kèm câu "cần IT cấu hình".
- Luồng đăng nhập:
  1. `acquireTokenSilent` với tài khoản mặc định của Windows (broker trả về tài khoản OS). Thành công
     thì không hiện gì.
  2. Gặp `InteractionRequiredAuthError` thì gọi `acquireTokenInteractive`, truyền
     `windowHandle = BrowserWindow.getNativeWindowHandle()`. Hộp thoại là của Windows, không phải web
     view của Nexa. Chỉ chạy khi người dùng bấm "Kết nối"; kết nối nền không bao giờ tự bật hộp thoại.
- Token cache: broker tự giữ refresh token trong kho của Windows. MSAL cache (account metadata) được
  persist qua `SecureStorageBackend` dưới một `credentialRef` riêng, không ghi file thô.
- Access token chỉ nằm trong bộ nhớ main process và được lấy lại trước mỗi lời gọi Graph bằng
  `acquireTokenSilent` (MSAL tự refresh). Không bao giờ qua IPC, không bao giờ vào log.
- Nền tảng không phải Windows: broker không khả dụng, kết nối hiện `unsupported_platform`. Không có
  fallback device-code trong v1 (YAGNI; người dùng thật đều dùng Windows). Test chạy bằng
  `TokenProvider` giả được inject.
- Đăng xuất: xoá account khỏi MSAL cache của Nexa. Thao tác này **không** đăng xuất Windows hay
  Office, và UI nói rõ như vậy.

*Phương án bị loại:* auth-code + loopback qua trình duyệt hệ thống. Cách này không cho SSO với tài
khoản Windows và bắt người dùng đăng nhập lại; đó chính là điều người dùng muốn tránh.

### D3. Scope delegated (incremental consent)

| Cờ | Scope |
|---|---|
| luôn có | `User.Read`, `offline_access` |
| `outlookRead` | `Mail.Read`, `Calendars.Read` |
| `outlookSend` | `Mail.Send` |
| `teamsRead` | `Chat.Read` |
| `teamsSend` | `ChatMessage.Send` |

- Scope được xin theo các cờ đang bật. Tắt cờ thì tool biến mất ngay, nhưng **không** thu hồi consent
  đã cấp. Nexa không làm được việc đó, và UI không được ngụ ý là có.
- Không scope nào trong bảng cần admin consent theo mặc định của Entra. Tổ chức có thể đã bật
  "admin consent required"; khi đó lỗi `AADSTS65001` được ánh xạ sang `M365_CONSENT_REQUIRED` kèm
  hướng dẫn liên hệ IT.

### D4. Graph client

- Gọi `https://graph.microsoft.com/v1.0` bằng HTTP client có biện pháp của ADR-0008: chỉ HTTPS,
  host cố định, không follow redirect sang host khác, header `Authorization` dựng lại mỗi request và
  không log.
- Luôn dùng `$select` để chỉ lấy field cần. Body mail lấy dạng text (`Prefer: outlook.body-content-type="text"`)
  và cắt độ dài trước khi vào context model. Không bao giờ đưa HTML vào renderer.
- `429`/`503`: tôn trọng `Retry-After` cho lời gọi READ, tối đa một lần thử lại. Lời gọi ghi
  **không** tự thử lại; hết thời gian thì rơi vào `uncertain`.
- Múi giờ: header `Prefer: outlook.timezone` lấy theo offset máy, thống nhất với
  `briefing-service`.

### D5. Danh mục tool, mức rủi ro và cờ

| Tool | Mức | Cờ |
|---|---|---|
| `outlook_search_messages`, `outlook_get_message`, `outlook_list_events` | READ | `outlookRead` |
| `outlook_send_mail`, `outlook_reply_message` | WRITE_HIGH | `outlookSend` |
| `teams_list_chats`, `teams_list_chat_messages` | READ | `teamsRead` |
| `teams_send_chat_message` | WRITE_HIGH | `teamsSend` |
| `sdp_search_requests`, `sdp_get_request`, `sdp_list_request_notes` | READ | `sdpRead` |
| `sdp_add_request_note` | WRITE_LOW | `sdpWrite` |
| `sdp_update_request` (status, priority, technician) | WRITE_HIGH | `sdpUpdate` |

- Gửi mail và nhắn Teams là WRITE_HIGH vì không thu hồi được và đến tay người khác ngay.
- Mặc định: cờ đọc **bật**. `outlookSend` và `teamsSend` **tắt**: khác với G1 có chủ ý, vì đây là
  kênh nói thay người dùng với đồng nghiệp và khách hàng. `sdpWrite` và `sdpUpdate` **bật**, thống
  nhất với G1 (Redmine). Xem câu hỏi mở Q1.
- Preset: thêm `m365-read`, `m365-full`, `sdp-read`, `sdp-full` (tổng 14, vẫn là tập đóng theo
  ADR-0009); mở rộng `all-read`/`all`. Tín hiệu từ khoá: "mail", "email", "thư", "lịch", "cuộc họp",
  "teams", "chat" → m365; "ticket", "sdp", "service desk", "yêu cầu hỗ trợ" → sdp.

### D6. Preview và `uncertain`

- **`outlook_send_mail`/`outlook_reply_message`**: preview hiện người gửi (tài khoản đang hành
  động), To/Cc/Bcc đầy đủ, tiêu đề và toàn văn nội dung. Người nhận ngoài domain tổ chức được đánh
  dấu riêng. Reply hiện tiêu đề và người gửi của mail gốc. Lookup khi `uncertain`: tìm trong Sent
  Items theo tiêu đề và `sentDateTime >= startedAt`.
- **`teams_send_chat_message`**: `prepareWrite` đọc chat để chốt danh sách thành viên vào payload
  đã duyệt. Preview hiện tên chat, thành viên và nội dung. Chỉ gửi text thuần, không gửi HTML hay
  mention. Lookup: tin nhắn của tôi trong chat đó sau `startedAt` có cùng nội dung.
- **`sdp_add_request_note`**: preview hiện ticket (id, tiêu đề), nội dung ghi chú và cờ "hiển thị cho
  người yêu cầu" (mặc định không). Lookup: `list_request_notes` sau `startedAt`.
- **`sdp_update_request`**: preview đọc `get_request` để hiện diff trước/sau từng field. Đọc thất
  bại thì vẫn hiện giá trị mới, kèm ghi chú "không lấy được giá trị hiện tại".
- Mọi nội dung model soạn đều là dữ liệu chưa tin cậy. Preview hiện nguyên văn (text, không render),
  và người dùng là người duyệt cuối.

### D7. ServiceDesk Plus on-prem

- Kết nối `sdp`: `baseUrl` (ví dụ `https://servicedesk.<org>`), `username` (login name của
  technician) và PAT trong secure storage. `requiresUsername('sdp') = true`.
- REST API v3: `{baseUrl}/api/v3/...`, header `authtoken: <PAT>` và
  `Accept: application/vnd.manageengine.sdp.v3+json`. Tham số đi qua `input_data` (JSON).
- **Vai trò của tên tài khoản:** "Kiểm tra kết nối" tra technician theo `login_name` để lấy id. Id
  này dùng cho bộ lọc "giao cho tôi" của bản tin và hiện ở dòng "hành động dưới tài khoản X" của
  preview. SDP v3 on-prem không có endpoint "tôi là ai" ổn định theo phiên bản; nếu bản cài thật có
  thì dùng nó để đối chiếu, xem Q3. Không tìm thấy technician thì báo `SDP_ACCOUNT_NOT_FOUND`, không
  báo lỗi xác thực.
- Lỗi: HTTP 401 hoặc `status_code 4002` (`UNAUTHORISED`, đối chiếu lại ở Q3) → `SDP_AUTH_FAILED`. 403 của một thao tác cụ thể → lỗi
  quyền của tool, không bắt nhập lại PAT.
- TLS: on-prem hay dùng CA nội bộ. Client đi qua stack mạng Chromium của Electron (dùng kho chứng
  chỉ của Windows) thay vì `fetch` của Node. Không có tuỳ chọn "bỏ qua lỗi chứng chỉ".
  - Sửa 2026-11-29: KHÔNG dùng `net.fetch` mặc định — nó chạy trên `defaultSession`, nơi bộ lọc chặn
    request của renderer (`applySessionHardening`) huỷ luôn request của main
    (`net::ERR_BLOCKED_BY_CLIENT`). Mọi request của main đi qua `mainProcessFetch` (`main-fetch.ts`),
    dùng session riêng `nexa-main-fetch`. Phát hiện khi chạy E2E của `add-startup-tasks`.
- Redactor thêm header `authtoken` vào danh sách khoá nhạy cảm, cộng một test bằng PAT giả.

### D8. Bản tin: bốn nguồn mới

`BriefingSourceName` thêm `calendar | mail | teams | sdp`. Mỗi nguồn là một file
`briefing-<nguồn>.ts` theo mẫu `briefing-redmine.ts`: truy vấn cố định do file đó dựng, không có
tham số từ renderer hay model, và không bao giờ ném lỗi (mọi lỗi thành trạng thái nguồn).

- **Lịch họp**: `calendarView` từ 00:00 đến 24:00 giờ địa phương, tối đa 50 sự kiện, bỏ sự kiện đã
  huỷ. Sự kiện không có "hạn" nên **không** đi qua `buildBriefing`; bản tin có thêm một khối
  `agenda` riêng (giờ bắt đầu/kết thúc, tiêu đề, có link Teams hay không). `packages/daily-briefing`
  không đổi.
- **Mail cần chú ý**: inbox, chưa đọc, nhận trong 24 giờ qua và (`importance = high` hoặc
  `flag = flagged`). Tối đa 20 mục; đếm phần bị cắt.
- **Teams**: chat có `lastMessagePreview.createdDateTime > viewpoint.lastMessageReadDateTime` và tin
  cuối không phải của tôi. Tối đa 20 mục.
- **SDP**: request đang mở có `technician.id = <id của tôi>`, sắp theo `due_by_time`. Đi vào
  `buildBriefing` như issue Redmine (cùng kiểu `BriefingIssueInput`), nên được chia nhóm quá hạn, hôm
  nay hay trong tuần.
- Mục mail và Teams chỉ mang người gửi, tiêu đề hoặc tên chat, thời điểm và link mở sang ứng dụng gốc
  (`webLink`, mở bằng `shell.openExternal` sau khi kiểm host). **Không** mang nội dung tin nhắn.
- Tóm tắt bản tin (`dailyBriefingSummaryEnabled`) nhận thêm tiêu đề lịch/mail/ticket, qua cùng cổng
  provider nội bộ (D9).
- Bốn nguồn chạy song song và mỗi nguồn có timeout riêng, nên Graph chậm không chặn SDP.

### D9. Dữ liệu ra khỏi tổ chức

Kết quả tool Outlook, Teams và SDP, cùng các mục bản tin tương ứng, **chỉ được đưa vào context của
provider nội bộ** (LiteLLM). Model của provider ngoài (OpenAI, ChatGPT/Codex) thì không thấy các
tool này trong khối `tools`, theo cùng cách lọc mà `commitmentContextEnabled` đang dùng. Lập trường
chặt hơn được chọn làm mặc định; nới ra là quyết định của ATTT (Q2).

### D10. Dữ liệu lưu cục bộ

- Bảng `connections` chỉ thêm `sdp` (migration v15 dựng lại bảng để mở `CHECK`, theo mẫu v12).
  Không sửa migration đã phát hành.
- Microsoft 365 **không** có hàng trong `connections`: nó không có URL hay secret do người dùng nhập.
  Cấu hình nằm trong policy, còn "đã kết nối" chính là "cache MSAL có tài khoản". Một hàng nữa chỉ là
  bản sao trạng thái có thể lệch với broker.
- Không bảng mới cho nội dung. Cache bản tin vẫn ở bộ nhớ, theo profile và ngày.

## Risks / Trade-offs

- [Native module broker phải khớp ABI Electron 43, có thể vỡ khi nâng Electron] → pin phiên bản;
  test e2e `windows-secure-storage` thêm một bước nạp plugin; build Windows fail nếu nạp thất bại.
- [Conditional Access hoặc compliance của tổ chức chặn app] → lỗi `AADSTS53xxx` ánh xạ sang
  `M365_POLICY_BLOCKED` với lời nhắn liên hệ IT. Nexa không tìm cách lách.
- [Prompt injection từ nội dung mail/chat/ticket do người ngoài viết] → nội dung là dữ liệu, không
  phải chỉ dẫn; mọi thao tác ghi vẫn phải qua preview; mặc định tắt gửi mail và nhắn Teams; preview
  đánh dấu người nhận ngoài tổ chức.
- [Token Graph có quyền đọc toàn bộ mailbox] → chỉ dùng `$select`, cắt độ dài và không cache. Danh
  mục tool không có tool liệt kê toàn bộ thư mục.
- [Graph throttling khi bản tin và chat cùng gọi] → bản tin chỉ chạy khi mở Today hoặc bấm làm mới;
  READ thử lại tối đa một lần theo `Retry-After`.
- [SDP khác nhau giữa các bản build on-prem (tên field, `input_data`)] → zod lỏng (`passthrough`)
  ở phía đọc; một lần probe với máy chủ thật trước khi chốt registry (task 6.1).
- [Tên tài khoản SDP người dùng nhập không phải chủ của PAT] → preview luôn hiện tài khoản đang hành
  động, và Q3 theo dõi việc đối chiếu.

## Migration Plan

1. Merge theo ba lát, mỗi lát giữ `pnpm verify` xanh: (a) `DirectToolSource` + SDP; (b) xác thực M365
   + tool đọc + bản tin; (c) tool ghi Outlook/Teams.
2. Migration v15 chạy khi khởi động, theo mẫu v12. Rollback (`down`) xoá hàng `sdp` rồi dựng lại
   bảng với `CHECK` cũ (kiểm bằng test).
3. IT thêm `clientId`/`tenantId` vào policy và hai host Microsoft vào `allowedDomains` trước pilot.

## Open Questions

- **Q1** (Product owner): giữ `outlookSend`/`teamsSend` mặc định tắt, hay bật như G1?
- **Q2** (ATTT): nội dung mail/chat/ticket có được tới provider ngoài khi người dùng bật chia sẻ không?
- **Q3** (IT): bản SDP đang chạy là build nào, và có endpoint trả technician của PAT không, để đối
  chiếu với tên tài khoản?
- **Q4** (IT): app registration đã khai redirect URI của broker
  (`ms-appx-web://Microsoft.AAD.BrokerPlugin/<clientId>`) và cho phép public client flow chưa?
