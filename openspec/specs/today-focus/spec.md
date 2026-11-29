# today-focus Specification

## Purpose
TBD - created by archiving change polish-ui-and-today-focus. Update Purpose after archive.
## Requirements
### Requirement: Nguồn lỗi và nguồn chưa thiết lập được trình bày khác nhau

Bản tin SHALL hiện mỗi nguồn đang lỗi (không phải `ok`, `empty` hay `not_configured`) thành một dòng riêng ở đầu bản tin, kèm lý do và hành động khôi phục như hiện nay. Các nguồn `not_configured` SHALL được gom thành **một** dòng ở cuối bản tin, nêu tên từng nguồn và có một hành động mở Cài đặt kết nối. Hệ thống SHALL NOT trình bày một nguồn chưa thiết lập hay đang lỗi như là "không có việc".

#### Scenario: Ba nguồn chưa kết nối

- **WHEN** Redmine, ServiceDesk Plus và Microsoft 365 đều `not_configured`, còn cam kết có một việc quá hạn
- **THEN** nhóm "Quá hạn" là nội dung đầu tiên sau phần tóm tắt, và cuối bản tin có đúng một dòng nêu tên cả ba nguồn kèm nút "Thiết lập kết nối"

#### Scenario: Một nguồn lỗi, một nguồn chưa kết nối

- **WHEN** Redmine trả lỗi timeout còn ServiceDesk Plus `not_configured`
- **THEN** dòng lỗi Redmine nằm ở đầu bản tin có nút "Thử lại", và ServiceDesk Plus được nêu tên trong dòng gom ở cuối

#### Scenario: Mọi nguồn đã kết nối

- **WHEN** không có nguồn nào `not_configured`
- **THEN** không hiện dòng gom

### Requirement: Check-in đang chờ đứng trước bản tin

Khi nhắc việc đang bật và có ít nhất một check-in chờ, khối check-in SHALL nằm ngay dưới phần chào và trước bản tin. Khi nhắc việc tắt, hoặc bật nhưng không có check-in chờ, hệ thống SHALL hiện một dòng thu gọn ở cuối màn Hôm nay thay cho thẻ check-in đầy đủ. Dòng này có hành động phù hợp (bật nhắc việc hoặc mở Mục tiêu). Câu nói rõ rằng nhắc việc dừng khi Nexa đóng SHALL vẫn hiện ở cả hai trạng thái.

#### Scenario: Có check-in chờ

- **WHEN** nhắc việc bật và có 2 check-in đến hạn
- **THEN** khối "Cần check-in" là khối nội dung đầu tiên sau phần chào

#### Scenario: Nhắc việc tắt

- **WHEN** nhắc việc tắt
- **THEN** không có thẻ check-in phía trên bản tin, và cuối màn có một dòng kèm nút "Bật nhắc việc" cùng câu giải thích nhắc việc chỉ chạy khi Nexa mở

#### Scenario: Tải lại khi đang có check-in chờ

- **WHEN** nhắc việc bật, đang có check-in chờ và main báo thay đổi khiến danh sách tải lại
- **THEN** khối check-in vẫn ở vị trí trước bản tin, không nhảy xuống cuối trang

#### Scenario: Tải lỗi

- **WHEN** danh sách check-in tải lỗi
- **THEN** khối check-in nằm ở vị trí trước bản tin và hiện lỗi kèm nút thử lại

#### Scenario: Lần tải đầu

- **WHEN** màn Hôm nay mới mở và chưa biết nhắc việc bật hay tắt
- **THEN** khối nhắc việc hiện trạng thái đang tải ở dạng thu gọn cuối trang

### Requirement: Thẻ check-in có một hành động chính và giữ đủ bốn hành động

Mỗi thẻ check-in SHALL hiện tối đa ba nút ở trạng thái mặc định: "Thực hiện", "Nhắc lại sau" và "Tuỳ chọn khác". "Nhắc lại sau" SHALL mở ngay trong thẻ ba lựa chọn 1 giờ, 1 ngày, 1 tuần, và chọn một lựa chọn là hẹn lại luôn. "Tuỳ chọn khác" SHALL mở "Bỏ qua", "Không nhắc việc này nữa" và "Mở hồ sơ liên quan" (khi có). Ngữ nghĩa của bốn hành động SHALL giữ nguyên. Các nút mở rộng SHALL công bố trạng thái mở/đóng cho trình đọc màn hình, và Escape SHALL đóng phần mở rộng rồi trả focus về nút đã mở nó.

#### Scenario: Hẹn lại một ngày

- **WHEN** người dùng bấm "Nhắc lại sau" rồi chọn "1 ngày"
- **THEN** suggestion chuyển `snoozed` với thời lượng 1440 phút sau đúng hai lần bấm

#### Scenario: Bỏ qua

- **WHEN** người dùng bấm "Tuỳ chọn khác" rồi "Bỏ qua"
- **THEN** suggestion chuyển `dismissed` như trước thay đổi

#### Scenario: Dùng bàn phím

- **WHEN** người dùng mở "Tuỳ chọn khác" bằng Enter rồi nhấn Escape
- **THEN** phần mở rộng đóng lại và focus nằm trên nút "Tuỳ chọn khác"

### Requirement: Không hiện thẻ hội thoại trống trên Hôm nay

Khi chưa có hội thoại nào, màn Hôm nay SHALL NOT hiện thẻ "Hội thoại gần đây". Nút bắt đầu việc mới ở phần chào SHALL vẫn hiện.

#### Scenario: Profile mới

- **WHEN** người dùng mở Hôm nay khi chưa có hội thoại
- **THEN** không có thẻ "Hội thoại gần đây", và nút "Bắt đầu một việc mới" vẫn hiện

