# list-first-editors Specification

## Purpose
TBD - created by archiving change list-first-editors. Update Purpose after archive.
## Requirements
### Requirement: Danh sách đứng trước form tạo mới

Trên Mục tiêu, Agent và Nexa nhớ, khi danh sách đang dùng có ít nhất một mục, form tạo mới SHALL đóng lúc mở màn. Đầu trang SHALL có một nút mở form ("Tạo cam kết mới", "Tạo agent mới", "Thêm ghi nhớ") công bố trạng thái mở/đóng qua `aria-expanded`.

#### Scenario: Đã có cam kết

- **WHEN** người dùng mở Mục tiêu khi đang theo dõi 3 cam kết
- **THEN** danh sách "Đang theo dõi" hiện trong màn hình đầu, ô "Kết quả muốn đạt" không hiện, và nút "Tạo cam kết mới" có `aria-expanded="false"`

#### Scenario: Mở form

- **WHEN** người dùng bấm "Tạo cam kết mới"
- **THEN** form hiện ra, focus vào ô đầu tiên của form, và nút có `aria-expanded="true"`

### Requirement: Form tự mở khi danh sách đang dùng trống

Khi danh sách đang dùng trống và đã tải xong, form tạo mới SHALL mở sẵn, không có nút đóng, và nút mở form ở đầu trang SHALL không hiện. Mục đã lưu trữ hoặc đã hoàn thành SHALL NOT được tính là "có mục".

#### Scenario: Profile mới

- **WHEN** người dùng mở Agent lần đầu khi chưa có agent nào
- **THEN** form "Tạo agent mới" hiện sẵn và không có nút "Tạo agent mới" ở đầu trang

#### Scenario: Chỉ còn mục đã lưu trữ

- **WHEN** mọi ghi nhớ đều đã lưu trữ
- **THEN** form "Thêm ghi nhớ" hiện sẵn

#### Scenario: Đang tải

- **WHEN** danh sách đang tải
- **THEN** form không tự mở cho tới khi biết danh sách có trống hay không

### Requirement: Sửa một mục mở form với dữ liệu của mục đó

Bấm "Sửa" trên một mục SHALL mở form, nạp dữ liệu của mục đó và focus vào ô đầu tiên, bất kể form đang đóng hay mở.

#### Scenario: Sửa khi form đóng

- **WHEN** form đang đóng và người dùng bấm "Sửa" trên một agent
- **THEN** form mở với tiêu đề "Sửa agent", chứa tên của agent đó, và focus nằm ở ô Tên

### Requirement: Đóng form không làm mất bản nháp

Đóng form bằng nút ở đầu trang SHALL giữ nguyên nội dung đang gõ cho lần mở lại tiếp theo trong cùng phiên của màn đó.

#### Scenario: Đóng rồi mở lại

- **WHEN** người dùng gõ "Gọi lại khách hàng" vào form cam kết, đóng form, rồi mở lại
- **THEN** ô "Kết quả muốn đạt" vẫn chứa "Gọi lại khách hàng"

### Requirement: Sau khi lưu, người dùng thấy mục vừa ghi

Sau khi tạo hoặc lưu thành công, form SHALL đóng (trừ khi danh sách vẫn trống), và focus SHALL chuyển tới thẻ của mục vừa ghi, thẻ này được cuộn vào tầm nhìn. Toast xác nhận SHALL giữ nguyên như hiện nay.

#### Scenario: Tạo cam kết thứ hai

- **WHEN** đã có một cam kết và người dùng tạo thêm "Gửi báo cáo tháng 11"
- **THEN** form đóng, và thẻ "Gửi báo cáo tháng 11" trong danh sách đang giữ focus

#### Scenario: Lưu thất bại

- **WHEN** lưu bị lỗi
- **THEN** form vẫn mở với nguyên nội dung và lỗi hiện như hiện nay

