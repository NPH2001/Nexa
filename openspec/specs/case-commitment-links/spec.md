# case-commitment-links Specification

## Purpose
TBD - created by archiving change connect-today-commitments-and-cases. Update Purpose after archive.
## Requirements
### Requirement: Quan hệ cam kết và hồ sơ có phạm vi profile

Hệ thống SHALL cho phép một cam kết liên kết tối đa một hồ sơ và một hồ sơ có nhiều cam kết.
Liên kết SHALL tuỳ chọn; main và repository SHALL kiểm tra cả hai đối tượng thuộc profile hiện tại.

#### Scenario: Gắn hồ sơ hợp lệ
- **WHEN** người dùng lưu liên kết giữa cam kết và hồ sơ cùng profile
- **THEN** hệ thống lưu caseId và giữ nguyên id, status, dueAt, checkInAt, sourceConversationId

#### Scenario: Liên kết khác profile hoặc hồ sơ không tồn tại
- **WHEN** yêu cầu chứa caseId khác profile hoặc đã bị xóa
- **THEN** hệ thống từ chối toàn bộ mutation, không đổi nội dung hoặc liên kết cam kết và không tiết lộ dữ liệu hồ sơ

### Requirement: Liên kết chỉ thay đổi qua thao tác lưu

Hệ thống SHALL chỉ tạo/gắn/gỡ/chuyển liên kết sau hành động lưu tường minh và SHALL thực hiện nguyên tử.
Mở màn hình, dựng bản tin và chạy checklist SHALL NOT tự tạo hoặc thay đổi cam kết.

#### Scenario: Hủy bản nháp
- **WHEN** người dùng mở tạo cam kết từ hồ sơ rồi hủy
- **THEN** không có cam kết hoặc liên kết mới được lưu

#### Scenario: Lỗi khi lưu
- **WHEN** cập nhật nội dung và liên kết gặp lỗi trong transaction
- **THEN** cả nội dung lẫn liên kết giữ giá trị trước thao tác

### Requirement: Nhãn nội bộ tồn tại sau khi gỡ liên kết

Cam kết từng liên kết hồ sơ SHALL có dataScope=internal_only, không được hạ nhãn trong change này.
Mọi đường gửi context, tool result hoặc tóm tắt tới provider ngoài SHALL loại nội dung và metadata
của những cam kết đó trước invocation. Nội dung nhạy cảm SHALL được mã hóa và SHALL NOT xuất hiện trong log.

#### Scenario: Gỡ liên kết rồi dùng provider ngoài
- **WHEN** người dùng gỡ liên kết hoặc xóa hồ sơ rồi chat qua provider ngoài
- **THEN** title, nextAction và metadata hồ sơ của cam kết không nằm trong payload gửi đi

#### Scenario: Provider nội bộ
- **WHEN** context dùng provider nội bộ và cam kết đủ điều kiện theo chính sách context hiện có
- **THEN** cam kết được sử dụng mà không bỏ qua ownership, giới hạn context hoặc feature gate

### Requirement: Vòng đời hai đối tượng độc lập

Xóa hồ sơ SHALL gỡ liên kết nhưng giữ cam kết, thời hạn, trạng thái và nhãn nội bộ.
Xóa cam kết SHALL NOT xóa hồ sơ hoặc báo cáo; purge profile SHALL xóa cả hai cùng cache liên quan.

#### Scenario: Xóa hồ sơ có cam kết
- **WHEN** người dùng xác nhận xóa hồ sơ sau khi được thông báo cam kết sẽ được giữ lại
- **THEN** cam kết còn nguyên id và nội dung, caseId=null và không còn liên kết điều hướng hỏng

#### Scenario: Nâng cấp dữ liệu cũ
- **WHEN** migration chạy trên DB có cam kết chưa hỗ trợ quan hệ hồ sơ
- **THEN** các cam kết cũ giữ dữ liệu và có caseId=null, dataScope=standard

#### Scenario: Purge profile
- **WHEN** profile bị purge
- **THEN** hồ sơ, cam kết, liên kết và cache của profile đó không còn truy xuất được

