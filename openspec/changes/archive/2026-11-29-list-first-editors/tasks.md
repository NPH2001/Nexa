## 1. Nền tảng

- [x] 1.1 Xác nhận `create` của commitments, agents, memory trả về bản ghi có `id` (D4); nếu không, cập nhật design trước khi làm tiếp
- [x] 1.2 `editor-disclosure-ui.ts`: `editorOpen` + test (yêu cầu, đang sửa, trống, đang tải, chỉ còn mục lưu trữ do nơi gọi tính)

## 2. Mục tiêu

- [x] 2.1 Nút "Tạo cam kết mới" ở header (`aria-expanded`/`aria-controls`), ẩn khi danh sách đang theo dõi trống; form ẩn khi đóng, giữ `draft`
- [x] 2.2 Sau tạo/lưu: đóng form, focus + cuộn tới `commitment-<id>` (`tabIndex={-1}`); "Viết cam kết đầu tiên" thay bằng form tự mở
- [x] 2.3 `commitmentMetaItems` trong `commitment-ui.ts` + test (chỉ trường đã đặt, thứ tự, nguồn đã xoá, hồ sơ chỉ khi BA bật); thẻ dùng một dòng thay `goal-meta`
- [x] 2.4 "Đã hoàn thành (n)" thu gọn, tự mở khi `focusCommitmentId` là cam kết đã hoàn thành

## 3. Agent

- [x] 3.1 Nút "Tạo agent mới", form theo `editorOpen`, focus thẻ agent sau khi lưu

## 4. Nexa nhớ

- [x] 4.1 Nút "Thêm ghi nhớ" trong khối đầu của Nexa nhớ, form theo `editorOpen` (chỉ tính ghi nhớ đang dùng), focus thẻ sau khi lưu

## 5. Giao diện và kiểm chứng

- [x] 5.1 CSS: dòng thông tin thẻ, nút header, mục thu gọn — chỉ token sẵn có; kiểm tra 620px và chủ đề tối
- [x] 5.2 E2E: helper `openCreateForm`; cập nhật mọi bước tạo trên profile đã có dữ liệu; thêm kiểm tra đóng-mở giữ bản nháp, focus thẻ sau khi tạo, "Đã hoàn thành (n)" thu gọn
- [x] 5.3 Chụp ảnh Mục tiêu, Agent, Nexa nhớ ở 1280×860 và 620px, sáng và tối
- [x] 5.4 Cập nhật `DESIGN.md` (Components, Interaction states)
- [x] 5.5 `pnpm verify` và `pnpm test:e2e` xanh
