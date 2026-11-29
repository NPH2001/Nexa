## 1. Contract và kiểm thử nền

- [x] 1.1 Cập nhật DESIGN.md với navigation, workspace và trạng thái lỗi theo change này.
- [x] 1.2 Bổ sung test hồi quy lifecycle cam kết, gate hồ sơ và bản tin Redmine trước khi sửa hành vi.
- [x] 1.3 Chốt schema caseId/dataScope và liệt kê mọi đường context/tool result/tóm tắt dùng cam kết.

## 2. Dữ liệu và quyền

- [x] 2.1 Thêm migration mới cho caseId, FK SET NULL, index và dataScope; test nâng cấp DB cũ.
- [x] 2.2 Mở rộng repository create/update/list theo hồ sơ, kiểm cùng profile và transaction rollback.
- [x] 2.3 Test gắn/gỡ/chuyển, xóa hai chiều, purge, mã hóa và internal_only bền vững.
- [x] 2.4 Mở rộng shared types/schema/IPC/preload; main bind profile và gate quan hệ theo baWorkbench.
- [x] 2.5 Lọc internal_only ở mọi đường provider ngoài, test payload và log không lộ nội dung.

## 3. Trải nghiệm hồ sơ và cam kết

- [x] 3.1 Dùng lại editor cam kết cho tạo từ hồ sơ và gắn/gỡ/chuyển liên kết, có save/cancel.
- [x] 3.2 Thêm vùng công việc hồ sơ, vùng completed, loading/empty/error/retry.
- [x] 3.3 Hoàn thành/mở lại bằng lifecycle cũ; test không đổi kết quả checklist và ngược lại.
- [x] 3.4 Xử lý xác nhận xóa hồ sơ, gate đổi trong phiên và ID không còn khả dụng.

## 4. Hôm nay và nhất quán dữ liệu

- [x] 4.1 Thêm navigation theo commitmentId/caseId và phục hồi origin/nhóm/scroll.
- [x] 4.2 Bổ sung metadata hồ sơ cho mục cam kết, giữ grouping/order/count và vòng đời check-in.
- [x] 4.3 Invalidate projection sau mutation, tái dùng snapshot Redmine và bỏ tóm tắt cũ.
- [x] 4.4 Chặn response revision cũ; test lỗi từng nguồn, đổi ngày, gate và purge cache.

## 5. Verification và tài liệu

- [x] 5.1 E2E: hồ sơ → cam kết → Hôm nay → đúng hồ sơ → hoàn thành → mở lại → restart.
- [x] 5.2 E2E: gắn/chuyển/gỡ, xóa hồ sơ giữ cam kết, hủy bản nháp và feature tắt/bật.
- [x] 5.3 Chạy targeted tests, pnpm verify, pnpm build và E2E phù hợp; ghi lại kết quả thực tế.
- [x] 5.4 Cập nhật runbook, giới hạn MVP và hướng dẫn dữ liệu internal_only sau gỡ liên kết.

## Kết quả verification (2026-11-29)

- `pnpm verify` (lint + typecheck + vitest): sạch — 104 file test, 1526 test pass.
- `pnpm build`: thành công.
- Targeted: `packages/local-store/src/case-commitment-links.test.ts` (migration v14, nâng cấp DB v13,
  rollback, gắn/chuyển/gỡ, rollback transaction, xoá hai chiều, purge, mã hoá/log, lifecycle độc lập
  với checklist), `briefing-service.test.ts` (projection đọc lại, snapshot Redmine, đoạn dẫn theo
  input, metadata hồ sơ lỗi, gate), `ipc.test.ts` (ownership, gate BA tắt/bật, purge dọn cache),
  `commitment-tools.test.ts` và `commitment-context.test.ts` (lọc `internal_only` trước provider ngoài).
- E2E (`pnpm test:e2e`, Linux/WSLg): 39 pass, 2 skip (test chỉ chạy trên Windows), 1 fail không liên
  quan: "phím mũi tên đi qua các mục Cài đặt, và màu đã chọn còn sau khi mở lại app" — lần mở lại
  không mock Codex nên dùng CLI `codex` thật đã đăng nhập trên máy chạy test, app không tự mở Cài đặt.
  Hai E2E của change này (5.1, 5.2) pass.
- Ghi chú 4.1: các nhóm trên bản tin Hôm nay không thu gọn được, nên ngữ cảnh phục hồi là origin + vị
  trí cuộn.
