## ADDED Requirements

### Requirement: Lịch họp hôm nay trong bản tin
Khi Microsoft 365 đã kết nối và `outlookRead` bật, bản tin SHALL có khối lịch họp gồm các sự kiện
chưa huỷ từ 00:00 đến 24:00 giờ địa phương, sắp theo giờ bắt đầu. Nhãn "bản tin chưa gồm lịch họp"
SHALL chỉ còn hiện khi nguồn lịch không ở trạng thái `ok` hoặc `empty`.

#### Scenario: Có cuộc họp hôm nay
- **WHEN** người dùng mở Today và lịch có ba sự kiện hôm nay
- **THEN** khối lịch họp hiện ba sự kiện kèm giờ bắt đầu/kết thúc và dấu hiệu có link Teams

#### Scenario: Chưa kết nối Microsoft 365
- **WHEN** Microsoft 365 chưa kết nối
- **THEN** nguồn lịch có trạng thái `not_configured`, và bản tin nói rõ là chưa có lịch họp thay vì
  hiện "không có cuộc họp"

### Requirement: Mail và chat cần chú ý
Bản tin SHALL có nguồn `mail` (inbox, chưa đọc, nhận trong 24 giờ, quan trọng cao hoặc đã gắn cờ) và
nguồn `teams` (chat có tin chưa đọc mà tin cuối không phải của tôi), mỗi nguồn tối đa 20 mục kèm số
mục bị cắt. Mục SHALL chỉ mang người gửi, tiêu đề hoặc tên chat, thời điểm và link mở sang ứng dụng
gốc; mục SHALL NOT mang nội dung tin nhắn.

#### Scenario: Mở một mail từ bản tin
- **WHEN** người dùng bấm vào một mục mail
- **THEN** Nexa mở `webLink` của mail bằng trình mở mặc định của hệ điều hành, sau khi kiểm host thuộc
  Microsoft

#### Scenario: Có hơn 20 mail cần chú ý
- **WHEN** có 27 mail thoả điều kiện
- **THEN** bản tin hiện 20 mục và ghi "còn 7 mail nữa"

### Requirement: Ticket SDP trong bản tin
Khi kết nối `sdp` đã kiểm tra thành công và `sdpRead` bật, bản tin SHALL lấy các request đang mở có
technician là tài khoản đã cấu hình, và chia nhóm theo hạn (`due_by_time`) như issue Redmine.

#### Scenario: Ticket quá hạn
- **WHEN** một ticket được giao cho tôi có `due_by_time` trước hôm nay
- **THEN** ticket nằm trong nhóm "Quá hạn" cùng với cam kết và issue Redmine quá hạn

### Requirement: Nguồn độc lập và không ném lỗi
Mỗi nguồn mới SHALL chạy song song với timeout riêng, và SHALL chuyển mọi lỗi thành trạng thái nguồn
(`unauthenticated`, `unavailable`, `error`, …). Một nguồn lỗi SHALL NOT chặn hay làm rỗng nguồn khác.

#### Scenario: Graph không phản hồi
- **WHEN** Graph hết thời gian chờ trong khi SDP trả kết quả bình thường
- **THEN** lịch, mail và Teams hiện trạng thái `unavailable` kèm nút thử lại, còn ticket SDP và cam kết
  vẫn hiện đầy đủ

### Requirement: Nội dung công việc chỉ tới provider nội bộ
Kết quả tool Outlook/Teams/SDP và các mục bản tin tương ứng SHALL chỉ được đưa vào context của provider
nội bộ. Với provider ngoài, các tool này SHALL NOT có trong khối `tools`, và tóm tắt bản tin SHALL NOT
nhận các mục đó.

#### Scenario: Chat với model provider ngoài
- **WHEN** hội thoại đang dùng một model OpenAI
- **THEN** không tool `outlook_*`, `teams_*` hay `sdp_*` nào có trong khối `tools` gửi đi
