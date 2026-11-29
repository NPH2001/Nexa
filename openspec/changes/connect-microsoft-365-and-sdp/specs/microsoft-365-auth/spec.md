## ADDED Requirements

### Requirement: Đăng nhập Microsoft 365 bằng tài khoản Windows
Hệ thống SHALL lấy token Microsoft Graph qua MSAL Node với broker WAM, dùng tài khoản Entra đang đăng
nhập Windows. Hệ thống SHALL thử lấy token im lặng trước, và chỉ mở hộp thoại tài khoản của Windows
khi broker đòi tương tác và người dùng đã chủ động bấm "Kết nối".

#### Scenario: SSO im lặng thành công
- **WHEN** người dùng bấm "Kết nối Microsoft 365" trên máy đã đăng nhập tài khoản Entra của tổ chức
- **THEN** kết nối chuyển sang trạng thái đã kết nối, hiện tên và UPN của tài khoản, và không có hộp
  thoại nào hiện ra

#### Scenario: Broker đòi tương tác
- **WHEN** lấy token im lặng trả `InteractionRequiredAuthError`, trong lúc người dùng đang bấm "Kết nối"
- **THEN** hệ thống mở hộp thoại tài khoản của Windows, gắn với cửa sổ Nexa

#### Scenario: Làm mới nền không bật hộp thoại
- **WHEN** một lời gọi Graph từ bản tin hoặc tool cần token mới, và lấy token im lặng thất bại
- **THEN** lời gọi trả trạng thái `unauthenticated`, và không có hộp thoại nào tự mở

### Requirement: Cấu hình ứng dụng lấy từ policy tổ chức
Hệ thống SHALL đọc `clientId` và `tenantId` từ policy tổ chức, và SHALL NOT cho người dùng nhập hay
sửa hai giá trị này.

#### Scenario: Policy thiếu cấu hình
- **WHEN** policy không có `clientId` hoặc `tenantId` cho Microsoft 365
- **THEN** kết nối hiện trạng thái `not_configured` kèm câu "cần IT cấu hình", và nút "Kết nối" bị
  vô hiệu hoá kèm lý do

### Requirement: Token không rời main process
Access token SHALL chỉ nằm trong bộ nhớ main process. Token SHALL NOT đi qua IPC, SHALL NOT được ghi
xuống đĩa ở dạng thô và SHALL NOT xuất hiện trong log. Metadata cache của MSAL SHALL được lưu qua
secure storage.

#### Scenario: Log một lời gọi Graph
- **WHEN** một lời gọi Graph thất bại và được log
- **THEN** bản ghi log không chứa header `Authorization` hay bất kỳ chuỗi token nào

### Requirement: Scope theo cờ tính năng
Hệ thống SHALL chỉ xin những scope delegated ứng với các cờ Outlook/Teams đang bật, cộng `User.Read`
và `offline_access`.

#### Scenario: Bật gửi mail
- **WHEN** người dùng bật `outlookSend` sau khi đã kết nối
- **THEN** lần lấy token tiếp theo xin thêm `Mail.Send`, và chỉ yêu cầu tương tác nếu broker đòi

#### Scenario: Tổ chức bắt admin consent
- **WHEN** Entra trả `AADSTS65001`
- **THEN** hệ thống báo `M365_CONSENT_REQUIRED` kèm hướng dẫn liên hệ IT

### Requirement: Nền tảng không hỗ trợ
Trên nền tảng không có broker WAM, hệ thống SHALL hiện kết nối Microsoft 365 ở trạng thái
`unsupported_platform` và SHALL NOT thử luồng đăng nhập khác.

#### Scenario: Chạy trên Linux
- **WHEN** Nexa chạy trên Linux
- **THEN** mục Microsoft 365 trong Settings nói rõ "chỉ hỗ trợ Windows", và không tool Outlook/Teams
  nào có trong khối `tools`

### Requirement: Đăng xuất chỉ trong phạm vi Nexa
Đăng xuất SHALL xoá tài khoản khỏi cache MSAL của Nexa. UI SHALL nói rõ rằng việc này không đăng xuất
Windows hay Office.

#### Scenario: Người dùng đăng xuất
- **WHEN** người dùng bấm "Ngắt kết nối Microsoft 365"
- **THEN** tool Outlook/Teams biến mất khỏi khối `tools`, các nguồn bản tin tương ứng chuyển sang
  `not_configured`, và phiên Windows/Office không bị ảnh hưởng
