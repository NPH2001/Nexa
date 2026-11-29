# Threat model — Nexa MVP

Nguồn: §11.3 của tài liệu thiết kế. Mỗi mối đe doạ ở đây có **biện pháp cụ thể trong mã** và
**test khẳng định biện pháp đó còn hiệu lực**. Cột "Test" là hợp đồng: gỡ test đi là gỡ luôn
bằng chứng rằng biện pháp còn đúng.

Cập nhật: 2026-08-01 · Trạng thái: **chưa có pentest độc lập** (TASKLIST T-11-15)

## Ranh giới tin cậy

```
┌─ Renderer (React) ─────── KHÔNG tin ────────────────────────────┐
│  Không Node, không file system, không mạng, không secret.       │
│  Coi như có thể bị chèn mã bất cứ lúc nào.                      │
└──────────────────── preload bridge (2 KB, allowlist) ───────────┘
                                 │ IPC + Zod validation
┌─ Main process ─────────── tin cậy ──────────────────────────────┐
│  Secret sống ở đây. Mọi lời gọi mạng xuất phát từ đây.          │
└─────────┬───────────────────────────┬───────────────────────────┘
          │ HTTPS + Bearer            │ stdio + env
     ┌────▼─────┐                ┌────▼──────────────┐
     │ LiteLLM  │                │ MCP Atlassian     │ ── KHÔNG tin output
     │ (nội bộ) │                │ (process con      │
     └──────────┘                │  HOẶC gateway HTTP│
                                  │  remote, ADR-0008)│
                                  └───────────────────┘
          │
     ┌────▼──────────────┐
     │ api.openai.com    │ ── NGOÀI tầm kiểm soát tổ chức
     │ (tuỳ chọn, F1)    │    Không quota, không usage log của tổ chức.
     └───────────────────┘    Tài liệu bị chặn theo mặc định (T16).
```

⚠️ Nhánh OpenAI là **sai lệch có chủ ý** so với §6 của tài liệu thiết kế
(_"Nexa không kết nối trực tiếp provider"_), được chấp nhận ngày 2026-08-01.
Xem [`OPEN-QUESTIONS.md`](../OPEN-QUESTIONS.md) mục F1.

Ba nguồn dữ liệu **không được tin**: đầu vào từ renderer, output của LLM, và kết quả trả về
từ MCP server.

## Bảng mối đe doạ (§11.3)

| #   | Mối đe doạ                                | Biện pháp trong mã                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Test                                                                                                            |
| --- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| T1  | Người dùng khác đọc lịch sử trên cùng máy | AES-256-GCM từng trường; master key bọc DPAPI CurrentUser; AAD gắn cột                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `local-store.test.ts` → đọc thẳng file `.db`, khẳng định không có plaintext                                     |
| T2  | Renderer bị XSS và đọc token              | `contextIsolation` + `sandbox` + `nodeIntegration:false`; CSP `connect-src 'none'`; preload chỉ expose 2 hàm với allowlist channel; secret không bao giờ đi ra renderer                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `main.test.ts`; eslint chặn import; alias bundler chặn build                                                    |
| T3  | Tool call bị thay đổi sau xác nhận        | Approval gắn `payload_hash`, kiểm tra lại tại `consume()` trên payload thật sắp gửi                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `agent-runtime.test.ts` §17.2-3, 3b                                                                             |
| T4  | Gọi tool vượt quyền                       | Allowlist ba tầng (registry Nexa ∧ feature flag ∧ server công bố); quyền cuối do PAT quyết định. **2026-08-22 (OPEN-QUESTIONS.md mục G1): chốt chặn cứng riêng cho DESTRUCTIVE đã bị gỡ theo yêu cầu "full quyền 98 tool"** — `jira_delete_issue`/`confluence_delete_page`/`confluence_delete_attachment` giờ chỉ còn cùng mức kiểm soát với WRITE_HIGH (feature flag + Confirmation Guard). **2026-11-29 (phản biện trục 2, A1–A3):** preview xoá phải đọc được tên đối tượng (không đọc được ⇒ `TOOL_TARGET_UNVERIFIED`, trừ attachment — xem báo cáo), và main hỏi lại bằng hộp thoại native mà renderer không bấm thay được | `mcp.test.ts` → "tool allowlist", "preview xoá vĩnh viễn (A1)"; `chat-controller.test.ts` → "xác nhận hai bước" |
| T5  | Gửi file ngoài ý muốn                     | Chỉ qua file picker; đường dẫn không rời main; preview lượng nội dung; allowlist model; tool upload Confluence chỉ nhận nội dung, không nhận đường dẫn cục bộ (phản biện trục 5, T1)                                                                                                                                                                                                                                                                                                                                                                                                                                            | `main.test.ts` → FileBroker; `agent-runtime.test.ts` → document policy                                          |
| T6  | Lộ dữ liệu qua log                        | Redactor ba lớp (tên trường, giá trị đã đăng ký, pattern); không có đường ghi sink bỏ qua redaction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `observability.test.ts` (44 test); `agent-runtime.test.ts` §17.2-7                                              |
| T7  | Bản cập nhật giả mạo                      | HTTPS + allowlist domain; xác minh SHA-256; **từ chối** khi manifest đòi chữ ký mà build chưa ký                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `main.test.ts` → UpdateService                                                                                  |
| T8  | Double-submit tạo trùng Jira              | Ba lớp: UI khoá nút, guard tiêu approval một lần, unique index `idx_tool_calls_operation`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `agent-runtime.test.ts` §17.2-4; `local-store.test.ts`                                                          |

## Mối đe doạ bổ sung — không có trong §11.3

| #    | Mối đe doạ                                                                                                   | Biện pháp                                                                                                                                                                                                                                                                                                                             | Test                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| T9   | URL độc hại làm PAT bay sang host của kẻ tấn công (SSRF)                                                     | `validateBaseUrl`: chỉ HTTPS, chặn credential nhúng, chặn query/fragment; `joinUrl` từ chối URL tuyệt đối                                                                                                                                                                                                                             | `security.test.ts` → validateBaseUrl, joinUrl                      |
| T10  | MCP server trả link lừa đảo, người dùng bấm vào                                                              | `sanitizeExternalUrl` chỉ nhận link cùng host với hệ thống đã cấu hình                                                                                                                                                                                                                                                                | `security.test.ts` → sanitizeExternalUrl                           |
| T11  | Tiến trình khác trên máy đọc PAT qua `ps`                                                                    | Credential đi qua environment của process con, **không** qua argv                                                                                                                                                                                                                                                                     | `mcp.test.ts` → credential handling                                |
| T11b | Transport HTTP remote (ADR-0008) bị redirect/MITM, lộ bearer token + PAT                                     | `McpHttpClient` không mở cổng nào (chỉ gọi ra ngoài); HTTPS bắt buộc + không follow redirect + header dựng lại mỗi request, không cache; `ssl-verify` luôn `true` ở chặng gateway→Jira thật                                                                                                                                           | `http-client.test.ts`, `http-transport.test.ts`                    |
| T12  | Prompt injection giấu trong tài liệu                                                                         | `normalizeText` loại ký tự điều khiển và ký tự vô hình (zero-width, bidi override) trước khi đưa vào prompt                                                                                                                                                                                                                           | `document-processor.test.ts` → normalizeText                       |
| T13  | Electron rơi xuống backend mã hoá giả trên Linux                                                             | `SafeStorageBackend.productionGrade` trả false khi backend là `basic_text`                                                                                                                                                                                                                                                            | `security.test.ts` → basic_text guard                              |
| T14  | Cài đè bản Nexa cũ lên dữ liệu mới làm hỏng schema                                                           | Migration từ chối khi `schemaVersion` trên đĩa mới hơn app                                                                                                                                                                                                                                                                            | `local-store.test.ts` → migration                                  |
| T15  | Ciphertext bị chuyển từ cột này sang cột khác                                                                | AAD = `version:table.column`                                                                                                                                                                                                                                                                                                          | `security.test.ts`, `local-store.test.ts`                          |
| T16  | **Dữ liệu bị gửi ra provider ngoài tổ chức**                                                                 | IT có thể tắt toàn bộ OpenAI trực tiếp bằng `allowDirectOpenAi: false`; nếu bật, tài liệu vẫn FAIL-CLOSED và phải allowlist từng model dạng `openai:gpt-4o`                                                                                                                                                                           | `connection-config.test.ts`; `agent-runtime.test.ts`               |
| T17  | Người dùng không biết mình đang nói với model ngoài tổ chức                                                  | Nhãn "ngoài tổ chức" cạnh model, cảnh báo trong khung soạn tin, cảnh báo ở tab Cài đặt                                                                                                                                                                                                                                                | `app.e2e.ts` → nhóm provider ngoài tổ chức                         |
| T18  | Cùng model id ở hai provider gây gửi sai đích                                                                | Khoá tổng hợp `provider:modelId` ở mọi tầng: DB unique index, resolve model, selector UI                                                                                                                                                                                                                                              | `local-store.test.ts` → migration v2                               |
| T20  | Access token Graph lộ qua IPC/log/đĩa                                                                        | Token chỉ nằm trong main process, lấy im lặng trước mỗi lời gọi; IPC `m365:*` chỉ trả trạng thái + UPN; cache MSAL qua secure storage; log MSAL tắt kể cả PII; redactor che `accessToken`/`idToken` (ADR 0012)                                                                                                                        | `microsoft-graph.test.ts`, `ipc.test.ts` → m365                    |
| T21  | PAT ServiceDesk Plus bay sang host khác qua redirect, hoặc lọt vào log                                       | `validateBaseUrl` + allowlist lúc lưu; `redirect: 'manual'` và 3xx bị từ chối; header `authtoken` nằm trong denylist của redactor; PAT đọc ngay trước mỗi request                                                                                                                                                                     | `servicedesk-plus.test.ts`, `observability.test.ts`                |
| T22  | Prompt injection trong mail/chat/ticket điều khiển model gửi mail hay sửa ticket                             | Gửi/trả lời mail, nhắn Teams, ghi chú/cập nhật SDP đều qua preview + xác nhận gắn payload (ADR 0007); preview hiện toàn văn và đánh dấu người nhận ngoài tổ chức; thành viên Teams được chốt vào payload và kiểm lại lúc gửi; runtime thêm vào preview mọi trường sắp gửi mà preview viết tay bỏ sót (`withUnshownFields`, trục 5 T1) | `microsoft-graph.test.ts`, `agent-runtime.test.ts`                 |
| T23  | Nội dung mail/chat/ticket bị gửi tới provider ngoài                                                          | Tool `outlook_*`/`teams_*`/`sdp_*` không có trong khối `tools` của provider ngoài và bị từ chối nếu model đoán tên; mục bản tin không mang nội dung tin nhắn                                                                                                                                                                          | `provider-boundary.test.ts`, `briefing-service.test.ts`            |
| T24  | Link độc hại trên bản tin mở cửa sổ Electron có đặc quyền                                                    | Mọi cửa sổ mới bị chặn; link chỉ được mở bằng trình duyệt mặc định khi là https tới host Microsoft hoặc host của kết nối đã cấu hình                                                                                                                                                                                                  | `external-links.test.ts`                                           |
| T25  | Kiến trúc hệ thống ngân hàng (tên hệ thống, giao thức, message) lộ qua đĩa, log hoặc dữ liệu giả từ renderer | Cả sơ đồ mã hoá trong `ba_landscapes.payload_ciphertext`; log chỉ ghi số node/cạnh/luồng; main parse lại bằng `landscapeSchema` trước khi ghi; không có tool hay model nào đọc sơ đồ                                                                                                                                                  | `ba-landscape-repository.test.ts`, `ipc.test.ts` → sơ đồ kiến trúc |
| T19  | Binary đóng gói bị biến thành Node/inspector hoặc renderer dùng đặc quyền `file://`                          | Dùng protocol `nexa://` giới hạn trong renderer root; tắt fuses `RunAsNode`, `NodeOptions`, `NodeCliInspect`, `GrantFileProtocolExtraPrivileges`; chỉ tải `app.asar` có integrity validation; strict fuse config buộc review mọi fuse mới khi nâng Electron                                                                           | `renderer-protocol.test.ts`; `package:dir` + fuse gate             |

## Trường CẤM ghi log (T-03-2)

Danh sách này được thực thi bằng mã trong `packages/observability/src/redaction.ts`, không phải
bằng quy ước.

**Secret — thay bằng `[REDACTED]`**
`apiKey`, `api_key`, `key`, `secret`, `token`, `accessToken`, `refreshToken`, `personalToken`,
`personalAccessToken`, `pat`, `password`, `authorization`, `auth`, `credential`, `cookie`,
`sessionId`, `privateKey`, `masterKey`, `litellmApiKey`, `jiraPat`, `confluencePat`

**Nội dung nghiệp vụ — thay bằng `[CONTENT_REDACTED]:<độ dài>`**
`content`, `text`, `body`, `prompt`, `message(s)`, `delta`, `completion`, `choices`,
`extractedText`, `payload`, `arguments`, `input`, `output`, `result`, `description`, `summary`,
`title`, `comment`, `fields`, `query`

**Pattern nhận dạng ngay cả khi chưa đăng ký**
URL có credential nhúng · `Bearer <token>` · JWT · `sk-*` · chuỗi opaque ≥ 40 ký tự

**ĐƯỢC ghi** (§15.2 cần chúng để đối chiếu): `request_id`, `operation_id`, `error_code`,
tên tool, risk level, approval status, `durationMs`, số lượng và độ dài, tên host (không kèm
đường dẫn), mã phiên bản.

## Giả định bảo mật

Những điều dưới đây được **giả định đúng**. Nếu một giả định sai, mô hình này không còn giá trị.

1. **Tài khoản Windows của người dùng chưa bị chiếm.** DPAPI CurrentUser bảo vệ theo tài khoản;
   kẻ tấn công chạy được mã dưới tài khoản đó thì đọc được mọi thứ Nexa đọc được.
2. **Máy không bị cài keylogger / infostealer.** Nexa không chống được malware ở tầng OS.
3. **LiteLLM và Atlassian là hệ thống đáng tin.** Nexa gửi nội dung cho chúng theo đúng thiết kế.
   **OpenAI thì KHÔNG nằm trong giả định này** — nó là bên thứ ba ngoài tổ chức, và mọi biện
   pháp ở T16–T18 tồn tại vì lý do đó.
4. **Người dùng đọc màn hình xác nhận.** Toàn bộ cơ chế user-in-the-loop dựa vào giả định này.
   Đây là mắt xích yếu nhất và không có biện pháp kỹ thuật nào thay thế được.

## Chưa được xử lý

| Vấn đề                                                                            | Vì sao chưa                                                        | Tham chiếu                         |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------- |
| Chưa ký số bộ cài                                                                 | Chưa có certificate                                                | OPEN-QUESTIONS C3, TASKLIST T-02-5 |
| Chưa có pentest độc lập                                                           | Cần đội ATTT                                                       | TASKLIST T-11-15                   |
| Metadata vẫn lộ dù nội dung đã mã hoá (số lượng, thời điểm, độ dài)               | Hệ quả của per-field encryption                                    | ADR 0002                           |
| PAT Jira và Confluence chung một tiến trình MCP                                   | Package MCP nhận cả hai cùng lúc                                   | OPEN-QUESTIONS E3                  |
| Chưa có app-level password                                                        | §8.2 chỉ yêu cầu DPAPI                                             | OPEN-QUESTIONS B1                  |
| Allowlist domain mặc định rỗng                                                    | Fail-open có chủ ý; đề nghị ATTT bắt buộc điền                     | OPEN-QUESTIONS D2                  |
| **Chat (không kèm tài liệu) tới provider ngoài chỉ được cảnh báo, không bị chặn** | Chặn chat thì tính năng vô dụng; cần ATTT quyết                    | OPEN-QUESTIONS F1                  |
| **Không có usage log tập trung cho lời gọi OpenAI**                               | §11.2 cấm telemetry tập trung theo mặc định — hai yêu cầu xung đột | OPEN-QUESTIONS F2                  |
| Luồng WAM và module native của broker chưa chạy trên Windows thật                 | Chưa có tenant/app registration để thử                             | OPEN-QUESTIONS N4                  |
