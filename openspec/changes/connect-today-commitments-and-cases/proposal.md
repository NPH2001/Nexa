## Why

“Hôm nay”, cam kết và tab Hồ sơ đã tồn tại nhưng chưa tạo thành một luồng công việc liên tục.
Nhân viên phải tự nhớ cam kết thuộc hồ sơ nào và tìm lại hồ sơ khi đến hạn xử lý. Change này nối
ba bề mặt bằng quan hệ dữ liệu tường minh, dùng cam kết làm nguồn sự thật cho công việc.

## What Changes

- Cho phép mỗi cam kết liên kết tối đa một hồ sơ checklist trong cùng profile; một hồ sơ có nhiều cam kết.
- Tạo cam kết từ hồ sơ hoặc gắn/gỡ hồ sơ trên cam kết có sẵn, luôn qua thao tác lưu của người dùng.
- Thêm vùng “Công việc của hồ sơ” trong tab Hồ sơ hiện có, bao gồm trạng thái, bước tiếp theo và thời hạn.
- Từ Hôm nay mở đúng cam kết hoặc hồ sơ liên quan; từ hồ sơ quay lại Hôm nay với ngữ cảnh điều hướng được giữ.
- Làm mới dữ liệu cục bộ sau mutation, không cần khởi động lại và không buộc gọi lại Redmine.
- Bảo vệ thông tin nghiệp vụ trong context model, cache, log và khi feature gate thay đổi.

## Capabilities

### New Capabilities

- `case-commitment-links`: quan hệ, vòng đời, quyền truy cập và bảo vệ dữ liệu cam kết gắn hồ sơ.
- `case-workspace`: công việc trong hồ sơ và thao tác liên kết có xác nhận.
- `today-case-continuity`: điều hướng, hiển thị và nhất quán dữ liệu giữa Hôm nay, cam kết và hồ sơ.

### Modified Capabilities

Không thay thế requirement cũ. Các capability mới bổ sung hành vi cho `commitments`,
`document-checklist` và `daily-briefing`; dựng bản tin vẫn chỉ đọc, mutation là hành động riêng.

## Non-goals

- CRM, thực thể khách hàng, DMS, lịch/email, OCR, đồng bộ máy hoặc cộng tác nhiều người.
- Tự tạo công việc từ finding, tự đặt hạn, tự đổi trạng thái, tự gửi thông báo khách hàng.
- Quyết định phê duyệt hồ sơ, tín dụng hoặc giao dịch; đổi thuật toán/rule pack checklist.
- Liên kết Redmine issue với hồ sơ hoặc thay đổi lịch nhắc chủ động hiện có.

## Impact

- Local-store: migration bổ sung quan hệ và chính sách nội bộ; repository và truy vấn theo hồ sơ.
- Shared types, IPC/main/preload: schema, ownership/feature gate và invalidation.
- Renderer: TodayView, GoalPanel, tab Hồ sơ và điều hướng ứng dụng.
- Agent runtime và mọi đường tóm tắt/context cam kết: lọc dữ liệu nghiệp vụ trước provider ngoài.
- Không thêm dependency. Cập nhật DESIGN.md và runbook trong giai đoạn triển khai.
- Phụ thuộc chức năng đã có từ add-bank-document-checklists, add-commitment-engine,
  add-daily-briefing và switch-briefing-to-redmine; không suy diễn các checklist đã tick thành bằng chứng production.
