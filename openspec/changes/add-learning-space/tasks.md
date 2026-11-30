## 1. Nền tảng

- [x] 1.1 Cờ `features.learningSpace` (mặc định tắt, `forcedFeatures`) + test
- [x] 1.2 Kiểu domain `LearningPath`, `LearningSource`, `LearningLesson`, `LearningCard`, schema IPC và kênh `learning:*` trong `shared-types`
- [x] 1.3 Migration mới: bốn bảng, FK cascade, nội dung mã hoá + test migration và rollback
- [x] 1.4 `LearningRepository`: CRUD lộ trình, nguồn, bài, thẻ; trần 20 lộ trình, 5 nguồn; nhãn `data_scope` một chiều + test

## 2. Package thuần `packages/learning`

- [x] 2.1 `learningDataScope(sources)` + test
- [x] 2.2 Schema Zod cho đầu ra model (giới hạn bài/thẻ, `sourceRefs` phải thuộc request) + test
- [x] 2.3 Dựng prompt (rào nguồn bằng `fenceToolData`, cắt 60 000 ký tự có báo) + test
- [x] 2.4 `scheduleReview(card, grade, now)` theo D6 + test xác định
- [x] 2.5 `computeProgress(path)` + test

## 3. Main process

- [x] 3.1 Nạp nguồn: tài liệu qua `file:pick`; wiki qua parser URL cố định và đúng một tool đọc; tri thức BA chỉ `confirmed` + test
- [x] 3.2 `LearningGenerationJob`: `openOneShotModel` theo phạm vi, cổng tài liệu, retry 3 lần, trả bản nháp + test
- [x] 3.3 IPC `learning:*` bind cứng profile, từ chối khi cờ tắt + test
- [x] 3.4 Đếm thẻ đến hạn cho Hôm nay (chỉ số đếm) + test

## 4. Renderer

- [x] 4.1 Mục Tự học trên Sidebar sau cờ; `bridge.ts`
- [x] 4.2 `LearningView`: danh sách lộ trình (list-first), tạo lộ trình + thêm nguồn
- [x] 4.3 Duyệt bản nháp: sửa/bỏ bài và thẻ, nhãn "Model soạn — chưa đối chiếu nguồn", lưu
- [x] 4.4 Chi tiết lộ trình: bài học, đánh dấu đã học, tiến độ
- [x] 4.5 Phiên ôn: lật đáp án, bốn mức chấm, tạm ngưng/sửa thẻ
- [x] 4.6 Dòng "Ôn tập hôm nay" trên `TodayView`
- [x] 4.7 Logic UI thuần tách ra `learning-ui.ts` + test

## 5. Kiểm tra và tài liệu

- [x] 5.1 E2E: tạo lộ trình từ chủ đề với mock gateway, lưu, ôn một thẻ, thấy dòng trên Hôm nay
- [x] 5.2 Cập nhật DESIGN.md (điều hướng, hợp đồng dữ liệu Tự học) và OPEN-QUESTIONS (trần lộ trình, liên kết cam kết)
- [x] 5.3 `pnpm verify` sạch
