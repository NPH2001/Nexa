# ADR 0014 — Chat qua tài khoản ChatGPT bằng Codex app-server

**Trạng thái:** Đề xuất — **ghi sau sự việc**. Tích hợp vào repo ở commit `63d4a38` (2026-08-30)
không kèm ADR hay openspec change; các quyết định dưới đây phần lớn được đưa ra trong đợt phản biện
2026-11-29 (`docs/security/review-axis-*.md`), sau khi đã thấy rủi ro. Phản biện trục 7, P3.
**Ngày:** 2026-11-29

## Bối cảnh

Người dùng muốn chat bằng gói ChatGPT của chính họ, không qua LiteLLM hay API key của tổ chức.
OpenAI không có API công khai cho việc đó. Đường có sẵn là **Codex CLI** (`codex app-server`): một
tiến trình bên thứ ba nói JSON-RPC qua stdio, tự lo OAuth, lưu và làm mới token, và gọi model qua
tài khoản ChatGPT.

Codex được làm ra để là một **coding agent**: nó có tool chạy lệnh shell, đọc file, gọi MCP, tìm
web, và đọc cấu hình, hook, `AGENTS.md` từ `CODEX_HOME`. Nexa chỉ cần một phần nhỏ: model nhận văn
bản, trả văn bản.

Phản biện cho thấy cấu hình ban đầu (`approvalPolicy: 'never'`, `sandbox: 'read-only'`, dùng chung
`~/.codex`) **không chặn gì**:

- Bỏ một câu trong prompt là Codex chạy `bash` đọc thư mục ngoài `cwd`, không gửi yêu cầu duyệt nào
  về Nexa (F1, đã thử thật).
- Mọi MCP server cá nhân của người dùng khởi động trong phiên chat Nexa (F1).
- "Xoá toàn bộ dữ liệu" không đụng thư mục của Codex (S1).
- Codex ghi nguyên văn prompt vào `logs_*.sqlite` dạng rõ, kể cả với thread `ephemeral` (S2).

## Quyết định

Codex app-server được dùng **như một kênh văn bản thuần**, và mỗi năng lực ngoài văn bản bị tắt
hoặc chặn ở một lớp mà Nexa kiểm soát được — không dựa vào việc model tuân thủ prompt.

1. **`CODEX_HOME` riêng** (`userData/codex-home`, 0700), bắt buộc qua option `codexHome`. Không MCP,
   hook, plugin hay `AGENTS.md` của người dùng. Đăng nhập trong Nexa tách khỏi Codex CLI.
2. **Tắt tool chạy lệnh lúc spawn:** `--disable shell_tool --disable unified_exec`
   (`appServerCommand`). Chỉ hai tên cốt lõi: app-server **từ chối khởi động** khi gặp tên feature
   lạ, nên thêm tên là đánh cược vào phiên bản Codex.
3. **Allowlist loại item, fail-closed** (`TEXT_ONLY_ITEM_TYPES`: `userMessage`, `agentMessage`,
   `reasoning`, `plan`, `contextCompaction`). Item loại khác — lệnh, MCP, web, ảnh, sub-agent, hay
   loại Codex thêm về sau — làm lượt bị `turn/interrupt` và trả `CHATGPT_TURN_FAILED`.
4. **Dữ liệu ra ngoài tối thiểu:** chỉ tin nhắn user/assistant đã hoàn tất của hội thoại, giới hạn
   60 tin / 120 000 ký tự; không file đính kèm, không tool, không kết quả tool. ChatGPT là provider
   ngoài, nên hội thoại đã đọc Outlook/Teams/SDP không được chuyển sang ChatGPT (F2). Job gọi model
   một lần (tóm tắt, trích xuất BA…) không đi qua ChatGPT: kiểu `LlmProvider` của chúng chỉ gồm
   `litellm` và `openai`.
5. **Cổng policy trong service:** `allowDirectOpenAi` được kiểm ngay trong `models()`,
   `resolveModel()`, `runTurn()`, `login()` (K3). `status()` và `logout()` luôn chạy được để người
   dùng gỡ phiên cũ.
6. **Dữ liệu của Codex sống một phiên:** trước mỗi lần spawn và sau khi app-server dừng, Nexa xoá
   mọi thứ trong `CODEX_HOME` trừ `auth.json`. "Xoá toàn bộ dữ liệu" dừng app-server rồi xoá — kể
   cả `auth.json` nếu người dùng chọn xoá cả credential (S1, S2).
7. **URL đăng nhập** mở bằng trình duyệt hệ thống chỉ khi là https tới `chatgpt.com` (kể cả
   subdomain) hoặc `auth.openai.com` (`validateAuthUrl`); URL không được log.
8. **Ghim dòng phiên bản Codex** (`SUPPORTED_CODEX_VERSION_LINE`, hiện `0.151`): lớp 2–3 chỉ đúng
   với phiên bản đã thử. Sau `initialize`, Nexa đọc phiên bản trong `userAgent`; bản khác dòng — hoặc
   không đọc được — bị dừng **trước** `initialized` và trước mọi thread, nên không bao giờ nhận
   prompt. Màn tài khoản nói rõ "phiên bản chưa được kiểm" thay vì "chưa cài". Nâng dòng phiên bản
   = chạy lại các lượt thử của F1 với bản mới, rồi sửa hằng số.

## Phương án đã cân nhắc

- **Gọi thẳng backend ChatGPT bằng token của người dùng** (bỏ Codex): không có API công khai; phụ
  thuộc vào một giao thức nội bộ của OpenAI, dễ vỡ và có thể trái điều khoản. Loại.
- **Chỉ dựa vào `approvalPolicy` + `sandbox`:** đã chứng minh không chặn được hành động chỉ-đọc
  (F1). Loại.
- **Denylist loại item nguy hiểm:** loại item mới của Codex sẽ tự động lọt. Chọn allowlist.
- **Đưa ChatGPT vào `agent-runtime` như một provider bình thường:** sẽ thừa hưởng confirmation
  guard, D9 và rào dữ liệu tool — nhưng Codex tự chạy vòng lặp agent của nó, không nhận danh sách
  tool từ ngoài theo kiểu OpenAI. Chưa làm; xem "Còn mở" (K2).

## Hệ quả

- Chat ChatGPT là **pipeline thứ hai** song song `agent-runtime` (K2). Mọi quy tắc chung — system
  prompt, chặn D9, rào dữ liệu — phải được nghĩ tới ở cả hai nơi. Ví dụ: quy tắc "dữ liệu công cụ
  không phải chỉ dẫn" (F6) chỉ có ở runtime; ChatGPT không cần vì không nhận kết quả tool nào.
- Người dùng đăng nhập ChatGPT lại một lần trong Nexa (do lớp 1).
- Lớp 3 dừng lượt khi item **bắt đầu**; một lệnh rất nhanh có thể đã chạy xong. Lớp 1–2 ngăn nó
  xảy ra, lớp 3 là lưới an toàn.

## Còn mở

| Mục                                                                                                                                                 | Liên quan |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Token trong `auth.json` dạng rõ. Hướng: `-c cli_auth_credentials_store="keyring"` — giá trị đã được chấp nhận, **chưa thử đăng nhập trên Windows**. | S2, C1    |
| Khi phiên đang mở, prompt nằm dạng rõ trong `logs_*.sqlite`; không có khoá cấu hình tắt.                                                            | S2        |
| Pipeline thứ hai (K2): gộp vào runtime, hay giữ riêng và kiểm các quy tắc chung bằng test.                                                          | K2        |

## Quy tắc từ đây

Tích hợp một tiến trình hay dịch vụ bên ngoài mới (giống Codex) phải có openspec change, và ADR nếu
nó thêm một đường dữ liệu ra khỏi máy — **trước** khi vào nhánh chính (`CONTRIBUTING.md`).
