# system-landscape Specification

## Purpose
TBD - created by archiving change add-system-landscape-simulator. Update Purpose after archive.
## Requirements
### Requirement: Sơ đồ kiến trúc nằm trong Nghiệp vụ

Khi `baWorkbench` bật, đích **Nghiệp vụ** SHALL có tab **Kiến trúc**. Khi cờ tắt, tab và các kênh
IPC `ba:landscape:*` SHALL NOT dùng được. Mỗi profile SHALL có đúng một sơ đồ kiến trúc.

#### Scenario: Cờ tắt

- **WHEN** `baWorkbench` tắt và renderer gọi `ba:landscape:get`
- **THEN** IPC trả lỗi tính năng đang tắt và không đọc DB

#### Scenario: Lần đầu mở

- **WHEN** người dùng mở tab Kiến trúc trên profile chưa có sơ đồ
- **THEN** màn hình hiện trạng thái trống có nút "Thêm hệ thống" và không có node nào

### Requirement: Người dùng tự khai báo hệ thống

Người dùng SHALL thêm, sửa, xoá node. Mỗi node SHALL có tên (bắt buộc, 1–80 ký tự, không trùng
tên không phân biệt hoa thường trong cùng sơ đồ), một nhóm thuộc `channel | integration | core |
payment | card | external | data | other`, và mô tả tuỳ chọn (≤ 1000 ký tự). Node mới SHALL được
đặt ở một vị trí trống trong khung nhìn hiện tại.

#### Scenario: Thêm node

- **WHEN** người dùng thêm node "Core T24" nhóm `core`
- **THEN** node hiện trên sơ đồ với màu của nhóm `core` và được chọn sẵn

#### Scenario: Trùng tên

- **WHEN** đã có node "ESB" và người dùng đặt tên node khác là "esb"
- **THEN** hệ thống từ chối lưu và báo tên đã tồn tại ngay tại ô tên

### Requirement: Kết nối có hướng giữa hai hệ thống

Người dùng SHALL tạo cạnh có hướng từ một node tới một node khác (không tự nối chính nó), kèm giao
thức (text tự do ≤ 40 ký tự, tuỳ chọn) và mô tả (≤ 1000 ký tự, tuỳ chọn). Giữa cùng một cặp
nguồn–đích SHALL cho phép nhiều cạnh khi chúng khác giao thức.

#### Scenario: Tạo kết nối

- **WHEN** người dùng nối "Mobile Banking" → "API Gateway" với giao thức "REST"
- **THEN** sơ đồ vẽ mũi tên từ Mobile Banking tới API Gateway có nhãn "REST"

#### Scenario: Tự nối

- **WHEN** người dùng chọn cùng một node làm nguồn và đích
- **THEN** hệ thống không tạo cạnh

### Requirement: Toàn vẹn tham chiếu khi xoá

Xoá một node SHALL xoá các cạnh nối với nó sau khi người dùng xác nhận số cạnh bị xoá. Hệ thống
SHALL từ chối xoá node hoặc cạnh đang được một luồng giao dịch dùng, và SHALL nêu tên các luồng đó.

#### Scenario: Node có cạnh nhưng không có luồng

- **WHEN** người dùng xoá node "CRM" có 2 cạnh và không luồng nào dùng các cạnh đó
- **THEN** hộp thoại xác nhận nêu "2 kết nối" sẽ bị xoá; xác nhận xong thì node và 2 cạnh biến mất

#### Scenario: Cạnh đang được luồng dùng

- **WHEN** người dùng xoá cạnh ESB → Core mà luồng "Chuyển tiền liên NH" dùng
- **THEN** hệ thống không xoá và báo cạnh đang dùng trong "Chuyển tiền liên NH"

### Requirement: Sơ đồ tương tác

Sơ đồ SHALL vẽ được trong app, không cần mạng. Người dùng SHALL kéo node để đổi vị trí; vị trí SHALL
được lưu cùng sơ đồ. Chọn một node hoặc cạnh SHALL mở khung chi tiết để xem và sửa. Mỗi node SHALL
nhận được focus bằng bàn phím; khi một node đang chọn, phím mũi tên SHALL dịch nó. Sơ đồ SHALL
đọc được ở chủ đề sáng và tối.

#### Scenario: Kéo node

- **WHEN** người dùng kéo node "Napas" sang chỗ khác rồi mở lại app
- **THEN** node "Napas" nằm ở vị trí mới và các cạnh nối với nó vẽ theo vị trí đó

#### Scenario: Dùng bàn phím

- **WHEN** người dùng Tab tới node "Core T24", nhấn Enter rồi nhấn mũi tên phải
- **THEN** khung chi tiết của "Core T24" mở và node dịch sang phải

### Requirement: Lưu trữ cục bộ, mã hoá và có giới hạn

Sơ đồ SHALL lưu trong DB cục bộ theo profile, nội dung (tên, mô tả, giao thức, luồng) SHALL được mã
hoá như dữ liệu BA khác, và SHALL NOT ghi vào log. Một sơ đồ SHALL có tối đa 100 node, 300 cạnh và
50 luồng; vượt giới hạn thì hệ thống từ chối lưu và nói rõ giới hạn nào. Dữ liệu từ renderer SHALL
được validate lại ở main trước khi lưu.

#### Scenario: Dữ liệu không hợp lệ từ renderer

- **WHEN** renderer gửi `ba:landscape:save` có cạnh trỏ tới node không tồn tại
- **THEN** main từ chối lưu và DB giữ nguyên bản trước

#### Scenario: Không lộ nội dung

- **WHEN** sơ đồ có node tên "Core T24" được lưu
- **THEN** cột dữ liệu trong `ba_landscapes` không chứa chuỗi "Core T24" dạng rõ và log không chứa nó

