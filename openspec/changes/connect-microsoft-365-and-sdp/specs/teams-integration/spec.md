## ADDED Requirements

### Requirement: Tool đọc chat Teams
Hệ thống SHALL cung cấp `teams_list_chats` và `teams_list_chat_messages` ở mức READ, thuộc cờ
`teamsRead`, chỉ cho chat 1-1 và chat nhóm. Nội dung tin nhắn SHALL được chuyển về text thuần và cắt
độ dài trước khi vào context model.

#### Scenario: Đọc tin nhắn của một chat
- **WHEN** model gọi `teams_list_chat_messages` cho một chat
- **THEN** kết quả gồm người gửi, thời điểm và nội dung text của các tin gần nhất, không có HTML hay
  card đính kèm

#### Scenario: Yêu cầu đọc channel
- **WHEN** người dùng hỏi về tin nhắn trong một channel Teams
- **THEN** không tool nào đọc được channel, và model không có đường gọi nào tới endpoint channel

### Requirement: Gửi tin Teams qua preview
`teams_send_chat_message` SHALL là WRITE_HIGH thuộc cờ `teamsSend`, mặc định tắt. Tool chỉ gửi text
thuần vào một chat đã tồn tại. `prepareWrite` SHALL chốt danh sách thành viên chat vào payload đã
duyệt, và preview SHALL hiện tên chat, thành viên và nội dung.

#### Scenario: Thành viên chat đổi trong lúc chờ xác nhận
- **WHEN** danh sách thành viên chat lúc thực thi khác danh sách đã chốt trong payload được duyệt
- **THEN** hệ thống không gửi, và báo người dùng xem lại preview

#### Scenario: Gửi tin rơi vào uncertain
- **WHEN** `teams_send_chat_message` hết thời gian chờ sau khi request đã gửi
- **THEN** hệ thống tìm tin của tôi trong chat đó sau thời điểm bắt đầu có cùng nội dung, và không tự
  gửi lại
