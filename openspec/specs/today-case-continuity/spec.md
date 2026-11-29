# today-case-continuity Specification

## Purpose
TBD - created by archiving change connect-today-commitments-and-cases. Update Purpose after archive.
## Requirements
### Requirement: Hôm nay mở đúng ngữ cảnh công việc

Mục cam kết trên bản tin SHALL mở đúng commitmentId và cung cấp mở caseId nếu liên kết hợp lệ,
feature bật và cùng profile. Hệ thống SHALL giữ ngữ cảnh quay lại gồm origin, nhóm mở và vị trí cuộn.

#### Scenario: Đi từ Hôm nay qua hồ sơ rồi quay lại
- **WHEN** người dùng mở hồ sơ từ cam kết trên Hôm nay rồi quay lại
- **THEN** đúng hồ sơ được chọn và Hôm nay phục hồi nhóm/vị trí trước đó

#### Scenario: Đối tượng đã bị xóa
- **WHEN** người dùng mở một liên kết cũ trỏ tới đối tượng đã bị xóa
- **THEN** UI thông báo không còn khả dụng và cho quay lại, không mở một hồ sơ hoặc cam kết khác thay thế

### Requirement: Liên kết không đổi quy tắc dựng bản tin

Bản tin SHALL giữ nhóm/thứ tự xác định, mốc thời gian địa phương và nguồn Redmine hiện có.
Mỗi commitmentId SHALL xuất hiện tối đa một lần trong danh sách bản tin dù có hồ sơ liên kết.
Mở hồ sơ hoặc dựng bản tin SHALL NOT thay đổi cam kết hay trạng thái check-in.

#### Scenario: Cam kết gắn hồ sơ đến hạn
- **WHEN** cam kết active gắn hồ sơ đến hạn hôm nay
- **THEN** bản tin chứa một mục trong due_today, có lý do thời gian và hành động mở hồ sơ

#### Scenario: Không có thời hạn
- **WHEN** cam kết active gắn hồ sơ không có dueAt/checkInAt
- **THEN** cam kết nằm in_progress và không được gán hạn từ tên hồ sơ hoặc finding

#### Scenario: Chỉ mở hồ sơ từ check-in
- **WHEN** người dùng chọn mở hồ sơ liên quan mà không chọn phản hồi check-in
- **THEN** trạng thái check-in và cam kết không đổi

### Requirement: Mutation cục bộ cập nhật mọi bề mặt

Sau mutation thành công, hệ thống SHALL làm mới projection của Today, Goals và workspace trước
khi coi thao tác cập nhật UI hoàn tất; SHALL không cần restart hoặc gọi lại Redmine khi snapshot còn
hiệu lực. Tóm tắt cũ SHALL bị loại khi input đổi. Response cũ SHALL NOT ghi đè revision mới.

#### Scenario: Hoàn thành rồi mở lại
- **WHEN** người dùng hoàn thành cam kết từ hồ sơ rồi mở lại cam kết đó
- **THEN** cam kết biến mất khỏi danh sách việc mở của bản tin rồi xuất hiện lại theo mốc hiện tại, giữ nguyên id

#### Scenario: Response cũ về muộn
- **WHEN** tải bản tin bắt đầu trước mutation nhưng trả về sau mutation
- **THEN** kết quả cũ bị loại hoặc dựng lại theo revision mới, không phục hồi trạng thái cũ

#### Scenario: Redmine lỗi
- **WHEN** Redmine không khả dụng nhưng dữ liệu cam kết/hồ sơ cục bộ đọc được
- **THEN** liên kết và công việc cục bộ vẫn dùng được, nguồn Redmine hiển thị lỗi riêng

#### Scenario: Lỗi tải metadata hồ sơ
- **WHEN** cam kết tải được nhưng metadata hồ sơ không tải được
- **THEN** bản tin vẫn hiển thị cam kết, báo ngữ cảnh hồ sơ chưa khả dụng và cho thử lại, không coi là hồ sơ đã bị xóa

#### Scenario: Khởi động lại
- **WHEN** ứng dụng khởi động lại sau khi đã lưu liên kết
- **THEN** liên kết được tải từ DB theo profile hiện tại và không phụ thuộc cache phiên trước

