## ADDED Requirements

### Requirement: Tool đọc Outlook
Hệ thống SHALL cung cấp `outlook_search_messages`, `outlook_get_message` và `outlook_list_events`
ở mức READ, thuộc cờ `outlookRead`. Mọi lời gọi SHALL dùng `$select` giới hạn field, và nội dung
mail SHALL được lấy dạng text rồi cắt độ dài trước khi vào context model.

#### Scenario: Đọc một mail dài
- **WHEN** model gọi `outlook_get_message` cho một mail có nội dung vượt giới hạn
- **THEN** kết quả trong context chỉ gồm phần đầu nội dung kèm dấu hiệu đã cắt, và không chứa HTML

#### Scenario: Liệt kê lịch theo khoảng ngày
- **WHEN** model gọi `outlook_list_events` từ ngày A đến ngày B
- **THEN** hệ thống gọi `calendarView` đúng khoảng đó theo múi giờ của máy và trả tiêu đề, giờ, địa
  điểm, người tổ chức

### Requirement: Gửi và trả lời mail qua preview
`outlook_send_mail` và `outlook_reply_message` SHALL là WRITE_HIGH thuộc cờ `outlookSend`, mặc định
tắt. Preview SHALL hiện tài khoản gửi, To/Cc/Bcc đầy đủ, tiêu đề và toàn văn nội dung, đồng thời đánh
dấu riêng người nhận ngoài domain tổ chức. Hệ thống SHALL chỉ gửi sau khi người dùng xác nhận trong
thời hạn approval.

#### Scenario: Gửi mail cho người ngoài tổ chức
- **WHEN** model đề xuất `outlook_send_mail` có một người nhận ngoài domain tổ chức
- **THEN** preview đánh dấu người nhận đó là "ngoài tổ chức", và mail chỉ được gửi sau khi người
  dùng xác nhận

#### Scenario: Cờ gửi đang tắt
- **WHEN** `outlookSend` tắt
- **THEN** `outlook_send_mail` và `outlook_reply_message` không có trong khối `tools`, và model gọi
  chúng thì nhận `TOOL_NOT_ALLOWED`

#### Scenario: Gửi mail rơi vào uncertain
- **WHEN** `outlook_send_mail` hết thời gian chờ sau khi request đã gửi
- **THEN** hệ thống không tự gửi lại, mà tìm trong Sent Items theo tiêu đề và thời điểm gửi sau lúc bắt
  đầu, rồi báo mail tìm được hoặc báo "chưa chắc chắn"

### Requirement: Không có thao tác phá huỷ trên mailbox
Danh mục SHALL NOT có tool xoá, chuyển thư mục, đánh dấu, tạo/sửa/huỷ sự kiện hay đọc/gửi file đính
kèm.

#### Scenario: Model gọi tool không có định nghĩa
- **WHEN** model đề xuất một tool `outlook_delete_message`
- **THEN** runtime trả `TOOL_NOT_ALLOWED`, và không request nào tới Graph
