## Why

Người dùng Nexa đọc tài liệu, wiki nội bộ và tri thức nghiệp vụ hằng ngày, nhưng không có chỗ để
biến những thứ đó thành kiến thức của chính mình: đọc xong là quên, và không có cách biết mình đã
nắm tới đâu. Change này thêm không gian **Tự học**: người dùng đặt một chủ đề cần học, Nexa soạn lộ
trình bài học từ nguồn người dùng chọn, sinh câu hỏi ôn, nhắc ôn theo lịch giãn cách và hiện tiến độ.

## What Changes

- Thêm cờ `features.learningSpace`, mặc định **tắt**, IT ghi đè được qua `forcedFeatures`. Cờ tắt
  thì không có mục điều hướng, không gọi model, và mọi IPC `learning:*` bị từ chối.
- Thêm mục **Tự học** trên thanh điều hướng, theo mẫu `list-first-editors`.
- **Lộ trình học** gồm: tên, mục tiêu, các nguồn, danh sách bài học và bộ thẻ ôn. Mỗi lộ trình
  thuộc một profile, nội dung được mã hoá khi lưu.
- **Bốn loại nguồn:**
  - tài liệu người dùng đưa vào (`file:pick` hoặc dán văn bản),
  - trang Confluence hoặc XWiki (đọc bằng tool đọc có sẵn, tham số do main dựng),
  - tri thức BA đã `confirmed`,
  - chủ đề không có nguồn: model tự soạn, và bài được gắn nhãn **"Model soạn — chưa đối chiếu nguồn"**.
- **Soạn lộ trình:** một job gọi model một lần, đầu ra JSON được kiểm bằng schema. Mỗi bài trích
  nguồn nó dựa vào. Model không tự ghi thẳng vào DB: người dùng xem bản nháp rồi mới lưu.
- **Ôn tập giãn cách:**
  - Người dùng tự chấm (Quên / Khó / Được / Dễ) sau khi lật đáp án.
  - Lịch ôn tính bằng hàm thuần. Model không chấm điểm và không quyết định lịch.
- **Tiến độ:** số bài đã học trên tổng số, số thẻ đến hạn, số thẻ đã vững. Không có chuỗi ngày
  liên tiếp hay điểm thưởng.
- **Hôm nay** có một dòng "Ôn tập hôm nay" khi cờ bật và có thẻ đến hạn.
- **Ranh giới dữ liệu theo nguồn:**
  - Lộ trình có nguồn wiki hoặc tri thức BA là `internal_only` và chỉ tới model nội bộ.
  - Tài liệu người dùng đi qua cổng tài liệu sẵn có (`assertModelMayReceiveDocuments`).
  - Chủ đề không có nguồn được tới model ngoài.
  - Nhãn của lộ trình chỉ nâng lên, không bao giờ hạ xuống.

## Capabilities

### New Capabilities

- `learning-space`: cờ tính năng, lộ trình học, nguồn và ranh giới dữ liệu, soạn bài bằng model,
  thẻ ôn và lịch giãn cách, tiến độ, dòng nhắc trên Hôm nay.

### Modified Capabilities

Không có. Hôm nay chỉ thêm một dòng nằm sau cờ mới; thứ tự và hợp đồng của các khu hiện có giữ nguyên.

## Impact

- `packages/shared-types`: cờ, kiểu domain, schema IPC, kênh `learning:*`.
- `packages/local-store`: migration mới (4 bảng), `LearningRepository`.
- Package mới `packages/learning` (thuần): schema đầu ra của model, dựng prompt, lịch giãn cách,
  tính tiến độ.
- `apps/desktop/src/main`: `learning-generation.ts` (job một lần), `ipc.ts`, `services.ts`.
- `apps/desktop/src/renderer`: `LearningView`, điều hướng `Sidebar`, `bridge.ts`, dòng trên `TodayView`.
- Không thêm dependency. Không thêm tool vào khối `tools` của chat (ADR 0009 không đổi).
