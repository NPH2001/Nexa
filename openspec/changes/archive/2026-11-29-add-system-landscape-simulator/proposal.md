## Why

BA làm việc với core banking phải hình dung một bức tranh không nằm trong tài liệu nào: kênh
(Internet/Mobile Banking, quầy), lớp tích hợp (ESB/API Gateway), core, và các hệ thống vệ tinh
(thẻ, Napas, AML, CRM…) nói chuyện với nhau qua giao thức gì, và một nghiệp vụ cụ thể — ví dụ
chuyển tiền liên ngân hàng — đi qua chúng theo thứ tự nào. Hiện bức tranh này sống trong đầu
người có kinh nghiệm hoặc trong một file draw.io tĩnh; người mới không "xem chạy" được một giao
dịch, và sơ đồ tĩnh không trả lời được câu "bước 4 gửi message gì, cho ai".

BA workbench đã có tri thức và tài liệu có cấu trúc, nhưng chưa có mô hình nào cho **hệ thống và
kết nối giữa chúng**. Change này thêm mô hình đó và một cách xem nó chuyển động.

## What Changes

- Thêm **sơ đồ kiến trúc hệ thống** (system landscape) trong đích **Nghiệp vụ**: người dùng tự
  khai báo node (hệ thống) và cạnh (kết nối có hướng) — không có dữ liệu ship sẵn, không có AI
  trích xuất ở change này.
- Node có tên, nhóm (kênh, tích hợp, core, thanh toán, thẻ, bên ngoài, dữ liệu, khác) và mô tả.
  Cạnh có giao thức (REST, SOAP, ISO 8583, MQ, file/batch… — text tự do) và mô tả.
- **Vẽ sơ đồ tương tác trong app**: node kéo thả được, vị trí được lưu; chọn node/cạnh để xem và
  sửa chi tiết.
- Thêm **luồng giao dịch**: một chuỗi bước có thứ tự, mỗi bước đi qua một cạnh (chiều đi hoặc
  chiều trả lời) kèm mô tả message/API.
- **Phát lại luồng**: bước trước/sau hoặc tự chạy; bước hiện tại được tô sáng trên sơ đồ, phần còn
  lại mờ đi, và khung bên cạnh hiện message của bước đó.
- Lưu cục bộ, mã hoá như dữ liệu BA khác; nằm sau công tắc `baWorkbench` hiện có.
- Đổi quyết định D8 của `add-ba-workbench` ("không dựng trình vẽ sơ đồ") cho riêng sơ đồ kiến trúc:
  vẽ bằng SVG tự dựng, **không thêm dependency UI**. Ghi bằng ADR mới.

Ngoài phạm vi: AI trích xuất kiến trúc từ tài liệu, nhánh lỗi/timeout/đảo giao dịch, nhiều sơ đồ
cho một profile, xuất Mermaid/draw.io, tự dàn layout.

## Capabilities

### New Capabilities

- `system-landscape`: mô hình node/cạnh do người dùng khai báo, sơ đồ tương tác (kéo thả, chọn,
  sửa), ràng buộc toàn vẹn, lưu trữ mã hoá.
- `transaction-flow-playback`: định nghĩa luồng giao dịch trên các cạnh của sơ đồ và phát lại từng
  bước có tô sáng.

### Modified Capabilities

(không có — `openspec/specs/` chưa có spec nào của BA workbench)

## Impact

- `packages/ba-kit`: thêm schema và hàm thuần cho landscape/flow (validate, xoá có kiểm tham chiếu,
  tính trạng thái tô sáng). Giữ nguyên ràng buộc chỉ phụ thuộc `zod` + `@nexa/shared-types`.
- `packages/local-store`: migration v16, bảng `ba_landscapes`, repository mới.
- `packages/shared-types`: kiểu dữ liệu, kênh IPC `ba:landscape:get`, `ba:landscape:save`.
- `apps/desktop`: handler IPC trong main; tab mới **Kiến trúc** trong `BaWorkbenchView`, component
  SVG sơ đồ và khung phát lại; CSS dùng token sẵn có.
- `docs/architecture/adr/0013-*`: vẽ sơ đồ kiến trúc bằng SVG tự dựng.
- `DESIGN.md`: mô tả tab Kiến trúc và các trạng thái tương tác.
