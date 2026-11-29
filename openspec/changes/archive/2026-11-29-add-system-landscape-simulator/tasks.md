## 1. Mô hình trong `ba-kit`

- [x] 1.1 `landscape/schema.ts`: Zod schema node/cạnh/luồng/bước với giới hạn (100/300/50/40, độ dài chuỗi, enum nhóm), `superRefine` toàn vẹn (cạnh trỏ node có thật, không tự nối, bước trỏ cạnh có thật, tên node/luồng không trùng không phân biệt hoa thường); test từng luật
- [x] 1.2 `landscape/edit.ts`: `addNode`, `updateNode`, `moveNode`, `removeNode` (trả cạnh sẽ xoá; từ chối kèm tên luồng khi bị dùng), `addEdge`, `removeEdge`, phép trên luồng/bước (thêm, sửa, xoá, đổi thứ tự); test
- [x] 1.3 `landscape/playback.ts`: `playbackFrame` (đảo nguồn/đích khi `response`) và `flowGaps`; test hàm thuần, kể cả cùng đầu vào cho cùng kết quả
- [x] 1.4 Export qua `index.ts`; test ranh giới dependency của `ba-kit` vẫn xanh

## 2. Lưu trữ và IPC

- [x] 2.1 Migration v16 `ba_landscapes` (up/down); test migrate từ v15
- [x] 2.2 `BaLandscapeRepository`: `get(profileId)`, `save(profileId, landscape)` mã hoá payload; test cascade theo profile và payload không chứa tên node dạng rõ
- [x] 2.3 Kiểu dữ liệu và kênh `ba:landscape:get`, `ba:landscape:save` trong `shared-types` (channels, schema input)
- [x] 2.4 Handler trong `ipc.ts` qua cổng `baWorkbench`; `save` validate bằng `landscapeSchema`, lỗi thì không ghi; không log nội dung; test IPC (cờ tắt, dữ liệu lỗi, lưu/đọc lại)
- [x] 2.5 Bridge renderer `ba.landscape.get/save`

## 3. Sơ đồ tương tác

- [x] 3.1 `landscape-ui.ts` + test: điểm cắt viền node cho đầu mũi tên, lệch cạnh song song cùng cặp node, chọn vị trí trống cho node mới, màu theo nhóm
- [x] 3.2 Tab **Kiến trúc** trong `BaWorkbenchView`; trạng thái trống, đang tải, lỗi tải
- [x] 3.3 Component `LandscapeDiagram` (SVG): vẽ node/cạnh/nhãn giao thức, kéo thả bằng pointer events, lưu khi thả, chọn node/cạnh, focus bàn phím và mũi tên dịch node đang chọn
- [x] 3.4 Khung chi tiết node/cạnh: thêm/sửa/xoá, báo trùng tên tại ô, hộp thoại xác nhận số cạnh bị xoá, báo luồng đang dùng khi từ chối xoá
- [x] 3.5 Thêm kết nối qua hai `<select>` nguồn/đích, giao thức, mô tả; chặn tự nối
- [x] 3.6 Lưu sau mỗi thay đổi; lỗi lưu hiện toast, giữ trạng thái trên màn hình

## 4. Luồng giao dịch

- [x] 4.1 Danh sách luồng: tạo, đổi tên, xoá; editor bước (chọn cạnh, chiều, message), đổi thứ tự; cảnh báo bước đứt theo `flowGaps`
- [x] 4.2 Chế độ phát lại: tô sáng theo `playbackFrame`, làm mờ phần ngoài luồng, khung "Bước i / n" + nguồn → đích + giao thức + message, danh sách bước chọn được, `aria-live`
- [x] 4.3 Điều khiển: nút và phím trái/phải, Esc thoát, nút bị vô hiệu ở đầu/cuối
- [x] 4.4 Tự chạy 2 s/bước, dừng ở cuối, dừng khi thao tác thủ công hoặc rời tab; tắt hiệu ứng dưới `prefers-reduced-motion`

## 5. Giao diện, tài liệu, kiểm chứng

- [x] 5.1 CSS chỉ dùng token sẵn có; kiểm 1280×860, 620px, sáng và tối
- [x] 5.2 E2E: bật BA, thêm 3 hệ thống + 2 kết nối, kéo một node, mở lại app thấy vị trí giữ nguyên; tạo luồng 2 bước, phát lại, sang bước 2, Esc thoát; xoá cạnh đang dùng bị từ chối
- [x] 5.3 ADR 0013: vẽ sơ đồ kiến trúc bằng SVG tự dựng (thay D8 chỉ cho sơ đồ kiến trúc; khi nào xét React Flow)
- [x] 5.4 `DESIGN.md` (tab Kiến trúc, trạng thái tương tác) và `docs/security/threat-model.md` (kiến trúc hệ thống là dữ liệu nhạy cảm, đã mã hoá)
- [x] 5.5 `pnpm verify` và `pnpm test:e2e` xanh
