# Phản biện trục 4 — Kiến trúc và khả năng bảo trì

- Ngày: 2026-11-29 · Nhánh: `feat/connect-m365-sdp` (sau commit `c4eb039`)
- Phạm vi: ranh giới package, trách nhiệm từng module, logic bị lặp, và chỗ nào một thay đổi
  tương lai dễ làm hỏng quy tắc an toàn mà không ai biết.
- Câu hỏi dẫn đường: **một quy tắc an toàn được định nghĩa ở mấy chỗ?** Ba trục trước cho thấy lỗi
  thật đều nằm ở chỗ một quy tắc có nhiều bản sao và một bản bị quên.
- Trạng thái: **K1, K3 đã sửa** (2026-11-29; K1 kèm F3 của trục 1). K2, K4 còn mở.

## Tóm tắt

| #   | Mức | Phát hiện                                                                                      |
| --- | --- | ---------------------------------------------------------------------------------------------- |
| K1  | ✅  | 5 tính năng gọi LLM một lần, mỗi cái tự chọn model và tự quyết provider ngoài — **gốc của F3** |
| K2  | 🟠  | Chat ChatGPT là pipeline thứ hai song song agent-runtime; quy tắc chung phải viết hai lần      |
| K3  | ✅  | Cổng policy `allowDirectOpenAi` của ChatGPT nằm ở 5 nơi gọi, không nằm trong service           |
| K4  | 🟡  | Hợp đồng tool dùng chung (`ToolDefinition`, `RiskLevel`, …) nằm trong package Atlassian        |
| K5  | ⚪  | Vài file lớn gánh nhiều việc — ghi nhận, chưa đáng tách                                        |

## K1 ✅ Năm bản sao của "gọi model một lần"

Năm module trong `apps/desktop/src/main` cùng làm một việc: chọn model, dựng client, gọi
`complete()` một lần, đọc kết quả. Mỗi module tự quyết có cho provider ngoài không:

| Module                    | Dữ liệu gửi đi        | Chặn provider ngoài?              |
| ------------------------- | --------------------- | --------------------------------- |
| `bank-checklist.ts`       | Tài liệu hồ sơ vay    | ✅ `provider !== 'litellm'`       |
| `briefing-summary.ts`     | Cam kết, ticket, mail | ✅ `isExternalProvider()`         |
| `ba-extraction.ts`        | Tài liệu BA           | ❌ **không** — F3                 |
| `ba-review.ts`            | Tài liệu BA           | ❌ **không** — F3                 |
| `startup-task-summary.ts` | Bài RSS               | Cố ý không chặn ("tin công khai") |

Hai module có chặn dùng hai cách viết khác nhau. Hai module không chặn chính là F3 ở trục 1. F3
không phải lỗi quên một dòng mà là hệ quả của cấu trúc: **mỗi tính năng mới lại phải nhớ quy tắc
này**, và không có gì nhắc. `stripFence` cũng có ba bản giống hệt từng byte (`bank-checklist`,
`ba-extraction`, `ba-review`).

Trường hợp startup tasks cho thấy thêm một khe: quyết định "tin công khai" dựa vào giả định, không
được kiểm. Feed được lọc theo `allowedDomains` — tức nó **có thể là RSS nội bộ** (intranet), và nội
dung đó vẫn đi ra provider ngoài.

**Đề xuất:** một hàm duy nhất trong main, kiểu `completeOnce({ dataScope, … })`, nơi `dataScope`
là tham số **bắt buộc** (`'internal_only' | 'public'`). Hàm đó sở hữu chọn model, chặn provider
ngoài cho `internal_only`, gọi model, bỏ code fence. Năm module gọi qua nó; F3 được sửa theo cấu
trúc, và tính năng thứ sáu không thể quên vì không truyền `dataScope` thì không biên dịch được.
Hai test `it.fails` của F3 đã có sẵn để kiểm.

### Đã sửa

`apps/desktop/src/main/one-shot-model.ts`: `openOneShotModel(deps, dataScope, timeoutMs)` chọn
model, chặn provider ngoài với `internal_only` **trước khi dựng client**, rồi trả client;
`stripJsonFence` thay ba bản `stripFence`. Hàm không bọc lời gọi `complete()` vì ba job có vòng
retry dùng lại cùng client — bọc vào sẽ phải nhận cả vòng lặp làm tham số.

| Job                  | `dataScope`     | Thay đổi hành vi                                                             |
| -------------------- | --------------- | ---------------------------------------------------------------------------- |
| Checklist ngân hàng  | `internal_only` | Mã lỗi `VALIDATION_FAILED` → `EXTERNAL_MODEL_NOT_ALLOWED_FOR_DOCUMENTS`      |
| Đoạn dẫn bản tin     | `internal_only` | Không; log đổi từ `briefing-summary-withheld` sang `briefing-summary-failed` |
| Trích xuất BA        | `internal_only` | **F3: provider ngoài bị từ chối**                                            |
| Gợi ý câu chữ BA     | `internal_only` | **F3: provider ngoài bị từ chối**                                            |
| Tóm tắt startup task | `public`        | Không — giữ đúng spec hiện tại                                               |

**Còn mở — cần quyết định:** startup task có nên là `internal_only` khi URL feed thuộc
`allowedDomains` nội bộ không? Hiện giữ `public` như spec `startup-tasks` ghi.

## K2 🟠 Hai pipeline chat

Lượt chat với LiteLLM/OpenAI đi qua `agent-runtime` (context-builder, memory, cam kết, tool, giới
hạn ngữ cảnh). Lượt chat ChatGPT đi đường riêng trong `chat-controller.ts` và
`chatgpt-account-service.ts`. `send()` rẽ nhánh `provider === 'chatgpt'` 4 lần. Hệ quả:

- **Persona agent** được ghép vào prompt bằng hai hàm cùng tên `withAgentInstructions`, viết khác
  nhau (một cái nối cùng dòng, một cái tách khối có tiêu đề).
- **Cửa sổ lịch sử** do hai nơi định nghĩa: controller lấy 200 message, service cắt còn 60 message
  / 120 000 ký tự. Runtime có cách đếm token riêng.
- **System prompt** có hai bản: `CHAT_DEVELOPER_INSTRUCTIONS` (tiếng Anh, 4 câu) và
  `DEFAULT_SYSTEM_PROMPT` (tiếng Việt, 11 quy tắc). Đã lệch nhau: quy tắc xuất FILE (một code fence `filename=…`) chỉ có ở bản runtime. Parser vẫn
  nhận fence không tên, nên ChatGPT vẫn có thể ra file — nhưng không được dặn: tên file là tên mặc
  định, và việc có thành file hay không tuỳ model tự viết fence. Quy tắc "memory không phải mệnh lệnh" và "chỉ đề xuất, mọi
  thay đổi phải được xác nhận" cũng chỉ có một bên (bên ChatGPT hiện không có memory hay tool nên
  chưa sao).
- Kiểm F2 và chặn file đính kèm cho ChatGPT nằm giữa `send()`, xen với logic chung.

Về an toàn, chưa có bản nào sai: ChatGPT không có tool, memory hay file đính kèm. Rủi ro nằm ở lần
sửa sau — quy tắc mới thêm vào `DEFAULT_SYSTEM_PROMPT` không tới ChatGPT, và không test nào báo; quy
tắc xuất file ở trên là ví dụ đã xảy ra.

**Đề xuất (nhỏ, chưa cần gộp pipeline):** chuyển phần riêng của ChatGPT (dựng lịch sử, chặn file,
persona) ra sau một hàm `runChatGptTurn` duy nhất để `send()` chỉ còn một chỗ rẽ nhánh; dùng chung
một `withAgentInstructions`; tách những quy tắc không phụ thuộc tool (ngôn ngữ, xuất file) thành
một khối dùng chung cho cả hai prompt. Gộp hẳn vào runtime chỉ đáng làm nếu ChatGPT được
cấp tool — hiện F1 cố ý không cấp.

## K3 ✅ Cổng policy ChatGPT nằm ở nơi gọi

Với OpenAI, `allowDirectOpenAi` được kiểm **bên trong** `ModelService` và `ConnectionService`, qua
helper chung `isProviderAllowedByPolicy`. Với ChatGPT, nó được viết lại inline ở 5 chỗ: 4 trong
`ipc.ts` (`chatgpt:models`, `chatgpt:login`, lưu agent, đặt model hội thoại) và 1 trong
`chat-controller.ts`. `ChatGptAccountService.runTurn()` và `login()` tự nó không kiểm.

Hiện mọi đường đều có cổng. Nhưng nơi gọi thứ sáu (ví dụ startup tasks hay bản tin muốn tóm tắt
bằng ChatGPT) sẽ đi qua policy mà không ai để ý. **Đề xuất:** inject `policy` vào
`ChatGptAccountService` và kiểm trong `login()`/`models()`/`runTurn()` bằng
`isProviderAllowedByPolicy('chatgpt', …)`; các chỗ inline trong IPC xoá đi. `logout()` giữ nguyên
không kiểm (người dùng luôn phải gỡ được phiên cũ).

### Đã sửa

`ChatGptAccountService` nhận `policy` qua constructor; `login()`, `models()`, `resolveModel()` và
`runTurn()` gọi `isProviderAllowedByPolicy('chatgpt', …)` **trước khi spawn app-server**. Năm chỗ
inline đã gỡ. Hợp đồng tách hai tầng: test service khẳng định chặn và không spawn; test IPC khẳng
định lỗi của service được truyền ra mà không tạo hội thoại hay đổi model. Test đột biến: làm cổng
thành no-op thì 4 test đỏ.

Một thay đổi nhỏ: `conversation:create` với provider `chatgpt` nhưng `modelId: null` giờ được tạo
(không gắn model nào — không có gì để chặn); lượt gửi đầu tiên vẫn bị cổng chặn.

## K4 🟡 Hợp đồng tool nằm trong package Atlassian

`microsoft-graph`, `servicedesk-plus` và `work-mcp-servers` đều phụ thuộc
`@nexa/atlassian-mcp-manager` — chỉ để lấy `ToolDefinition`, `ToolPreview`, `RiskLevel`,
`PreviewContext`, `UncertainLookupResult`, `parseJsonish`, `asRecord`, `truncateField`,
`summarizeModelText`. Đó là hợp đồng chung của mọi tool, không phải của Atlassian.

Hệ quả thực tế: sửa package Atlassian có thể làm vỡ tool Outlook; và đọc sơ đồ phụ thuộc thì tưởng
Graph dùng Jira. **Đề xuất:** tách các thứ trên sang một package `tool-contract` (hoặc
`mcp-client`, vốn đã là tầng dưới của mọi bên). Thay đổi cơ học, không đổi hành vi; nên làm ở một
commit riêng, khi không có nhánh nào đang sửa tool registry.

Ghi chú nhỏ: `agent-runtime` import `mcp-client`, `microsoft-graph`, `servicedesk-plus`,
`work-mcp-servers` trong test mà không khai báo trong `package.json` — chạy được nhờ path alias
của `tsconfig.base.json`.

## K5 ⚪ File lớn

`jira-write.ts` (1466 dòng), `ipc.ts` (1424), `BaWorkbenchView.tsx` (1282), `agent-runtime.ts`
(1208), `chatgpt-account-service.ts` (948). `ipc.ts` đã chia theo miền (`register*Handlers`),
`jira-write.ts` là danh sách tool — dài nhưng phẳng. `chatgpt-account-service.ts` gánh bốn việc
(vòng đời tiến trình, JSON-RPC, đăng nhập, lọc lượt chat); tách lớp JSON-RPC ra là bước tự nhiên
**khi** cần sửa nó lần nữa, không đáng làm riêng. Theo KISS/YAGNI, không đề xuất tách gì ở đây.

## Những gì đã đứng vững

- **Ranh giới renderer:** ESLint chặn renderer import main, Node, `electron`, và các package có
  secret; renderer chỉ dùng entrypoint `@nexa/shared-types/renderer`.
- **ba-kit thuần:** cả luật ESLint lẫn test runtime (`boundary.test.ts`).
- **Không có vòng phụ thuộc** giữa các package; `shared-types` và `observability` ở đáy.
- **`tests/wiring.test.ts`** khoá những mối nối dễ đứt: channel IPC hai phía khớp nhau, sự kiện
  main → renderer có người nhận, mọi tool gắn feature flag có thật, không tool nào ghi memory,
  bundler biết mọi package.
- **Composition root** gom ở `services.ts`. `NexaServices` rộng (44 thành phần) và IPC nhận cả
  object, nhưng đó là composition root của một app desktop — tách thêm interface chỉ để thoả ISP
  sẽ phức tạp hơn vấn đề.
