# Phản biện trục 3 — Bí mật và lưu trữ cục bộ

- Ngày: 2026-11-29 · Nhánh: `feat/connect-m365-sdp`
- Phạm vi: key, PAT, token MSAL, token ChatGPT và nội dung đã giải mã nằm ở đâu, bao lâu, và có
  bị xoá khi người dùng bấm "xoá toàn bộ dữ liệu" không.
- Trạng thái: **S1 đã sửa; S2 sửa phần log** (2026-11-29, có test hợp đồng). Token của S2 chờ
  kiểm trên Windows; S3 còn mở.

## Tóm tắt

| #   | Mức | Phát hiện                                                                           | Bằng chứng                               |
| --- | --- | ----------------------------------------------------------------------------------- | ---------------------------------------- |
| S1  | ✅  | "Xoá toàn bộ dữ liệu" không đụng `codex-home`: vẫn đăng nhập ChatGPT, prompt còn đó | `ipc.test.ts`, `codex-home.test.ts`      |
| S2  | 🟠  | Codex lưu token OAuth và **nguyên văn prompt** dạng rõ — ngoài mọi lớp mã hoá       | Đọc trực tiếp file của codex-cli 0.151.0 |
| S3  | 🟡  | `tool_calls.target_key`/`target_url` dạng rõ: lộ issue/trang nào đã bị tác động     | Quét schema                              |

S1 và S2 là **hệ quả của bản sửa F1** (trục 1): trước đó Codex dùng `~/.codex` của người dùng —
dữ liệu của Codex CLI, không phải của Nexa. Từ khi Nexa có `CODEX_HOME` riêng trong `userData`,
những file này là dữ liệu của Nexa và phải tuân theo cùng cam kết.

## S1 ✅ Xoá dữ liệu bỏ sót Codex

`data:purge` (`ipc.ts:1380`) xoá profile trong DB, xoá cache tìm kiếm, cache bản tin, và — nếu chọn
"xoá luôn credential" — `security.purgeAllSecrets()`. Không có gì chạm `userData/codex-home`:

- `auth.json` (token OAuth ChatGPT) còn nguyên ⇒ sau "xoá luôn credential", Nexa **vẫn đăng nhập
  ChatGPT**. Người dùng không có cách nào biết.
- `logs_*.sqlite` còn nguyên văn các prompt đã gửi qua ChatGPT (S2).

### Đã sửa

`data:purge` gọi `chatgpt.purgeLocalData(alsoDeleteCredentials)`: dừng app-server, **chờ tiến trình
thoát** (tối đa 3 giây), rồi xoá mọi thứ trong `codex-home` (`codex-home.ts`, `clearCodexData`) —
kèm `auth.json` khi chọn xoá credential. Lỗi xoá được ném ra để người dùng biết token còn trên máy.
Test đột biến: đảo thứ tự "dừng rồi xoá" thì test đỏ.

## S2 🟠 Codex lưu dạng rõ ngoài tầm Nexa — phần log đã sửa

Đọc trực tiếp các file mà 4 lượt thăm dò ở trục 1 để lại trong `~/.codex` (chỉ đếm, không in):

- `logs_2.sqlite`, bảng `logs`, cột `feedback_log_body`: **chứa nguyên văn prompt thăm dò** — dù
  thread được mở với `ephemeral: true`. `history.jsonl` và `sessions/` thì không có.
- `auth.json` (mode 600): `tokens` + `OPENAI_API_KEY` dạng rõ — không qua DPAPI như mọi credential
  khác của Nexa.

Mục 6 của pre-pilot checklist ("DB, file config và log không chứa prompt/file/API key/PAT dạng rõ")
được đánh ✅ vì test đọc `nexa.db` và `nexa.log` — test không biết tới thư mục của Codex.

**Hướng sửa đề xuất:**

1. Token: khởi động app-server với `-c cli_auth_credentials_store="keyring"` (Windows Credential
   Manager). Đã thử: giá trị được chấp nhận, giá trị lạ bị từ chối. **Chưa thử đăng nhập thật trên
   Windows** — Credential Manager giới hạn kích thước mỗi bản ghi và bộ token OAuth có thể vượt; cần
   kiểm trên máy Windows trước khi bật (cùng nhóm với OPEN-QUESTIONS C1).
2. Log — **đã sửa:** không có khoá cấu hình nào tắt `feedback_logs` (chuỗi `bounded_feedback_logs`
   gợi ý nó luôn bật). Nexa dọn mọi thứ trừ `auth.json` **trước mỗi lần spawn** (tàn dư sau crash
   hay kill) và **sau khi app-server dừng** lúc thoát app. Prompt dạng rõ giờ chỉ sống trong một
   phiên. Codex khởi động lại từ thư mục chỉ có `auth.json` như lần chạy đầu — đã thử với
   `CODEX_HOME` trống ở trục 1. Test đột biến: bỏ bước dọn trước khi spawn thì test đỏ.
3. Mục 6 pre-pilot đã được hạ xuống ⚠️ và cập nhật theo hiện trạng.

**Còn lại:** token trong `auth.json` vẫn dạng rõ tới khi bật keyring (bước 1); trong lúc phiên
ChatGPT đang mở, prompt vẫn nằm trong `logs_*.sqlite`.

## S3 🟡 Định danh đối tượng dạng rõ

`tool_calls.target_key` và `target_url` không mã hoá. Chúng không chứa nội dung, nhưng cho biết
issue, trang, ticket nào đã bị Nexa tạo/sửa/xoá — với hồ sơ ngân hàng, bản thân danh sách đó có
thể nhạy cảm. Đề xuất: mã hoá như các trường khác, hoặc ghi rõ lựa chọn giữ dạng rõ vào ADR 0002.

## Những gì đã đứng vững

- **Secure storage:** bản phát hành fail-closed khi backend không đạt chuẩn — kể cả bẫy
  `basic_text` của Electron trên Linux, nơi `isEncryptionAvailable()` vẫn trả `true`. Ghi file qua
  tmp + rename; DPAPI giải mã hỏng thì báo lỗi, **không** tự xoá credential.
- **MSAL:** token cache đi qua secure storage; log MSAL tắt hẳn, kể cả PII.
- **Log:** mọi bản ghi qua `Redactor` — chặn theo tên trường nội dung (`content`, `body`,
  `prompt`, `payload`, …) và theo mẫu bí mật (Bearer, JWT, `sk-…`, chuỗi opaque dài).
- **Gói chẩn đoán:** liệt kê từng trường, không dump object; chỉ hostname, không username.
- **Mạng của main:** SDP/Graph/feed đi qua partition không `persist:` — không cookie, không HTTP
  disk cache, nên nội dung ticket/mail không rơi vào `Cache/`.
- **File tạm:** pipeline đọc file vào RAM; `TempWorkspace` dọn tàn dư lúc khởi động.
- **Crash dump:** `crashReporter` không được bật; `Crashpad/` chỉ có `client_id`. Nếu sau này bật,
  dump của main sẽ chứa master key — cần quyết định trước.
- `userData` là `700`; file bên trong `644` không đọc được từ user khác.
