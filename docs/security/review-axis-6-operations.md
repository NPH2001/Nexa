# Phản biện trục 6 — Vận hành

- Ngày: 2026-11-29 · Nhánh: `feat/connect-m365-sdp` (sau commit `8f7619d`)
- Phạm vi: cập nhật và thu hồi phiên bản, migration, lưu giữ log, vòng đời tiến trình con, đường
  khởi động lỗi. Câu hỏi dẫn đường: **khi có sự cố thật, quy trình đã viết có chạy được không?**
- Trạng thái: **O1, O2, O3 đã sửa** (2026-11-29). Còn chờ quyết định: sao lưu DB trước migration (O1 bước 3).

## Tóm tắt

| #   | Mức | Phát hiện                                                                                                  |
| --- | --- | ---------------------------------------------------------------------------------------------------------- |
| O1  | ✅  | Thu hồi một bản có migration bằng cách "cài lại bản cũ" làm Nexa không mở được, và lỗi chỉ sai nguyên nhân |
| O2  | ✅  | "Giữ log chẩn đoán 7/14/30 ngày" không áp lên file log — file luôn giữ 14 ngày                             |
| O3  | ✅  | Thu hồi từ xa phụ thuộc cờ người dùng tắt được, trừ khi IT khoá bằng `forcedFeatures`                      |

## O1 ✅ Thu hồi xuyên migration

`release-recall.md` bước 2 đặt `rollbackTo` trong manifest; bản bị thu hồi hiện "Hãy cài lại bản
X" rồi đóng. Tài liệu không nhắc tới schema DB. Nhưng nếu bản bị thu hồi có migration (chỉ riêng
nhánh này đã thêm v17 và v18), bản cũ gặp DB mới hơn nó, và `LocalStore` (`store.ts:87`) từ chối
mở — đúng như T14 đòi hỏi, để không ghi hỏng dữ liệu.

Hệ quả khi làm đúng quy trình: **mọi người dùng đã cài bản bị thu hồi đều không mở được Nexa**.
Hộp thoại họ thấy:

> Không mở được cơ sở dữ liệu cục bộ.
> Đóng các phiên bản Nexa khác đang chạy rồi thử lại.

Thông báo sai nguyên nhân: Nexa đã giữ khoá một instance (`requestSingleInstanceLock`), mã lỗi
`LOCAL_DB_LOCKED` đánh dấu `retryable: true`, và thử lại không bao giờ được. `store.rollbackTo()`
có tồn tại nhưng ghi "chỉ công cụ chẩn đoán mới được gọi" — và không có công cụ nào gọi nó. Lối
thoát duy nhất là xoá `nexa.db`, tức mất toàn bộ lịch sử, cam kết, tri thức BA.

Thêm một khoảng trống test: hành vi "từ chối mở DB mới hơn" mà T14 dựa vào **chưa có test nào**.
Lượt này thêm cả hai: một test hợp đồng (từ chối và không ghi gì — xanh) và một `it.fails` (lỗi
phải nói đúng nguyên nhân, không retryable).

**Hướng sửa đề xuất:**

1. **Quy trình (làm ngay, không cần code):** `release-recall.md` thêm quy tắc — bản bị thu hồi có
   migration thì **không rollback, mà roll forward**: phát hành bản vá có version cao hơn, cùng
   schema. Manifest chỉ dùng `rollbackTo` khi bản đích có cùng `LATEST_SCHEMA_VERSION`.
2. **Mã lỗi riêng** `LOCAL_DB_NEWER_THAN_APP` (không retryable): "Dữ liệu được tạo bởi một bản
   Nexa mới hơn bản này. Hãy cài bản IT chỉ định — đừng xoá thư mục dữ liệu." Gỡ `.fails`.
3. **Cân nhắc:** sao lưu `nexa.db` trước khi áp migration (một bản, `nexa.pre-v<N>.db`), để bản
   cũ có đường khôi phục — đổi lại mất dữ liệu phát sinh sau khi nâng cấp. Cần quyết định của
   người vận hành, không làm mặc định.

**Đã sửa (bước 1, 2):** `release-recall.md` có cách c) — bản bị thu hồi có migration thì chỉ roll
forward, kèm cách kiểm `LATEST_SCHEMA_VERSION`. `LocalStore` ném `LOCAL_DB_NEWER_THAN_APP`
(không retryable, hint "đừng xoá thư mục dữ liệu"); `it.fails` đã thành test hợp đồng. Bước 3 chờ
quyết định.

## O2 ✅ Lưu giữ log không khớp UI

Màn Dữ liệu có ô "Giữ log chẩn đoán" (7/14/30 ngày, `logRetentionDays`). Giá trị đó chỉ dọn bảng
`local_audit` (`retention.ts:43`). File `logs/nexa*.log` được dọn bởi `FileSink` với
`retentionDays: 14` viết cứng (`services.ts:179`) — `FileSink` được dựng trước khi settings được
nạp, và chỉ dọn lúc khởi tạo. Chọn 7 ngày thì file log vẫn giữ 14; tổ chức cần 30 ngày để điều tra
thì file đã mất từ ngày 15.

**Đề xuất:** `FileSink` thêm `prune(days)`; `scheduleRetention` gọi nó cùng nhịp với dọn audit
(lúc khởi động và mỗi 6 giờ).

**Đã sửa:** `FileSink.prune(days)` (không ném khi thư mục log biến mất — nó chạy từ timer);
`scheduleRetention` gọi `fileSink?.prune(settings.logRetentionDays)`. Test: prune theo số ngày
truyền vào, và một test wiring khẳng định nhịp dọn có gọi nó.

## O3 ✅ Thu hồi từ xa là tuỳ chọn của người dùng

`rollback-required`/`unsupported-client` chỉ chạy khi `policy.updateManifestUrl` có **và**
`features.autoUpdate` bật — cờ mặc định tắt, và người dùng tự bật/tắt được. `release-recall.md`
có cảnh báo điều này (đánh đổi có ý thức của A8). Thiếu một câu: IT muốn đường chặn từ xa có hiệu
lực thì phải **khoá** cờ qua `forcedFeatures: { "autoUpdate": true }` trong `policy.json` — chỉ khai
`updateManifestUrl` thì người dùng tắt cờ là thoát. Đề xuất: thêm câu đó vào `release-recall.md`
và `it-deployment.md`.

**Đã sửa:** cả hai tài liệu có câu về `forcedFeatures: { "autoUpdate": true }`. `it-deployment.md`
còn ghi rõ ví dụ `policy.json` của chính nó (ép `autoUpdate: false` nhưng khai `updateManifestUrl`)
không có đường chặn từ xa, và ép `true` thì Nexa chỉ kiểm manifest, không tự tải hay cài gì.

## Những gì đã đứng vững

- **Khởi động lỗi** fail closed: ghi `app-startup-failed` vào file log trước khi hiện hộp thoại,
  nên vẫn còn dấu vết khi logger chính chưa tồn tại.
- **Một instance:** `requestSingleInstanceLock`; instance thứ hai chỉ đưa cửa sổ cũ lên.
- **Thoát app:** `will-quit` chặn thoát cho tới khi `services.dispose()` dừng Codex, bốn MCP
  server, runner trích xuất, dọn temp, đóng DB và flush log. Windows tắt máy không phát
  `will-quit` thì Codex vẫn được dọn ở lần spawn sau (S2).
- **Log xoay vòng** theo kích thước (8 MB × 5 file); ghi lỗi thì `FileSink` tự tắt, `MemorySink`
  vẫn giữ 2 000 bản ghi cho gói chẩn đoán.
- **Migration** chạy từng bản trong transaction; hỏng giữa chừng thì bản đó rollback, không để DB
  nửa vời.
- **Cập nhật:** manifest qua HTTPS + allowlist, gói xác minh SHA-256, manifest đòi chữ ký thì bị
  từ chối thay vì bỏ qua (chờ C3). Ba trạng thái bắt buộc chặn sử dụng chứ không chỉ hiện thông báo.
- **CI** có E2E trên Linux và Windows, build gói Windows và SBOM.
