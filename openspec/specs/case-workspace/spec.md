# case-workspace Specification

## Purpose
TBD - created by archiving change connect-today-commitments-and-cases. Update Purpose after archive.
## Requirements
### Requirement: Hồ sơ hiển thị công việc từ nguồn cam kết

Tab Hồ sơ SHALL hiển thị cam kết liên kết với title, nextAction, status, dueAt/checkInAt nếu có,
và vùng cam kết completed có thể mở. Hệ thống SHALL NOT lưu một bản task độc lập trùng cam kết.

#### Scenario: Tạo việc trong hồ sơ
- **WHEN** người dùng nhập title hợp lệ rồi lưu cam kết từ hồ sơ
- **THEN** một cam kết active được tạo với caseId hiện tại và xuất hiện trên Goals, workspace và bản tin theo quy tắc hiện có

#### Scenario: Chuyển cam kết sang hồ sơ khác
- **WHEN** người dùng xem hồ sơ cũ/mới và lưu chuyển liên kết
- **THEN** cam kết biến mất khỏi danh sách hồ sơ cũ và xuất hiện ở hồ sơ mới, giữ nguyên commitmentId

### Requirement: Trạng thái công việc không thay thế kết quả nghiệp vụ

Hoàn thành/mở lại cam kết SHALL theo lifecycle hiện có. Hệ thống SHALL NOT diễn giải hoàn thành
cam kết là phê duyệt hồ sơ, hoặc kết quả checklist là hoàn thành cam kết.

#### Scenario: Hoàn thành việc cuối cùng
- **WHEN** người dùng hoàn thành cam kết mở cuối cùng của hồ sơ
- **THEN** danh sách việc được cập nhật nhưng trạng thái hồ sơ và báo cáo checklist không đổi

#### Scenario: Checklist đạt các luật đã chạy
- **WHEN** kiểm tra hồ sơ trả tất cả mục passed
- **THEN** cam kết liên quan vẫn giữ trạng thái cũ

### Requirement: Workspace tuân thủ gate và hiển thị trạng thái rõ ràng

Hệ thống SHALL hiển thị loading, empty, error/retry riêng biệt. Khi baWorkbench tắt, main SHALL
chặn đọc hồ sơ và mutation liên kết; UI SHALL bỏ metadata/nút mở hồ sơ nhưng giữ quản lý cam kết.

#### Scenario: Lỗi truy vấn
- **WHEN** danh sách công việc của hồ sơ không tải được
- **THEN** UI hiển thị lỗi và thử lại, không hiển thị “chưa có công việc”

#### Scenario: Policy tắt trong phiên
- **WHEN** baWorkbench bị tắt khi workspace đang mở
- **THEN** nội dung hồ sơ được gỡ khỏi view/cache, truy cập tiếp bị chặn và người dùng có đường về Hôm nay

#### Scenario: Bật lại tính năng
- **WHEN** baWorkbench được bật lại
- **THEN** liên kết còn tồn tại có thể được tải lại sau kiểm tra quyền, không tạo thêm cam kết

