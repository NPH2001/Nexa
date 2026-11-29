# ui-polish Specification

## Purpose
TBD - created by archiving change polish-ui-and-today-focus. Update Purpose after archive.
## Requirements
### Requirement: Biểu tượng agent hiển thị không phụ thuộc font hệ thống

Hệ thống SHALL hiển thị biểu tượng agent bằng đồ hoạ vector cục bộ, ở cả bộ chọn biểu tượng, danh sách agent và bộ chọn agent trong hội thoại. Mỗi lựa chọn trong bộ chọn SHALL có tên đọc được bởi trình đọc màn hình. Giá trị biểu tượng lưu trữ và schema IPC SHALL NOT thay đổi.

#### Scenario: Máy không có font emoji

- **WHEN** người dùng mở màn Agent trên máy không cài font emoji
- **THEN** mỗi lựa chọn biểu tượng hiện một hình vẽ nhìn thấy được, không có ô vuông trống

#### Scenario: Agent tạo trước thay đổi

- **WHEN** một agent đã lưu với biểu tượng "📊" trước khi có thay đổi này
- **THEN** agent đó vẫn tải được và hiện đúng hình vẽ tương ứng, không cần migration

#### Scenario: Mọi giá trị đều có hình

- **WHEN** duyệt toàn bộ danh sách biểu tượng agent hợp lệ
- **THEN** mỗi giá trị có đúng một hình vẽ và một nhãn tiếng Việt, và không có hai giá trị trùng hình

### Requirement: Điều hướng Cài đặt không tràn ngang ở cỡ cửa sổ desktop

Ở độ rộng cửa sổ từ 760px trở lên, cột điều hướng Cài đặt SHALL NOT có thanh cuộn ngang. Nhãn dài SHALL xuống dòng bên trong cột.

#### Scenario: Cửa sổ mặc định

- **WHEN** người dùng mở Cài đặt ở cửa sổ 1280×860
- **THEN** cột điều hướng không có thanh cuộn ngang và nhãn "Dữ liệu & quyền riêng tư" hiện đầy đủ

### Requirement: Danh sách hội thoại ở sidebar có trạng thái trống

Khi không tìm kiếm và chưa có hội thoại nào, sidebar SHALL hiện một câu cho biết chưa có hội thoại.

#### Scenario: Profile mới

- **WHEN** người dùng mở app với profile chưa có hội thoại
- **THEN** dưới tiêu đề "Hội thoại gần đây" có câu "Chưa có hội thoại nào."

### Requirement: Trạng thái Jira/Confluence ở sidebar gọn và vẫn đầy đủ nghĩa

Dòng trạng thái Jira/Confluence ở chân sidebar SHALL hiện một nhãn ngắn nằm trên một dòng ở độ rộng sidebar mặc định. Câu trạng thái đầy đủ SHALL có trong tên truy cập và tooltip. Trạng thái SHALL NOT chỉ được thể hiện bằng màu.

#### Scenario: Đã sẵn sàng

- **WHEN** MCP Jira/Confluence sẵn sàng với 6 công cụ
- **THEN** sidebar hiện nhãn ngắn trên một dòng, và tên truy cập là "Jira/Confluence sẵn sàng (6 công cụ)"

### Requirement: Tiêu đề phụ dùng tiếng Việt theo glossary

Tiêu đề phụ của các màn Mục tiêu, Hoạt động và Agent SHALL viết bằng tiếng Việt, không chứa từ tiếng Anh nằm trong danh sách thay thế của `DESIGN.md`.

#### Scenario: Màn Mục tiêu

- **WHEN** người dùng mở Mục tiêu
- **THEN** tiêu đề phụ là "Việc bạn đã cam kết"

