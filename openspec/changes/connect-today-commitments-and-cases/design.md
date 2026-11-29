## Context

CommitmentRepository hiện lưu title, nextAction, status, dueAt/checkInAt và sourceConversationId,
chưa có caseId. BankChecklistCase có trạng thái kỹ thuật draft/reviewed, không phải trạng thái phê duyệt.
Hồ sơ nằm trong BA Workbench dưới cờ baWorkbench. TodayView đã hiển thị bản tin Redmine/cam kết,
check-in và mục tiêu. BriefingService có cache trong bộ nhớ theo ngày và invalidate().

Nguồn đối chiếu:
- packages/local-store/src/repositories/commitment-repository.ts
- packages/local-store/src/repositories/bank-checklist-repository.ts
- apps/desktop/src/renderer/components/TodayView.tsx
- apps/desktop/src/main/briefing-service.ts
- openspec/changes/switch-briefing-to-redmine/proposal.md

## Goals / Non-goals

Mục tiêu: người dùng mở được đúng hồ sơ từ công việc đến hạn, xử lý cam kết trong ngữ cảnh hồ sơ,
và nhìn thấy cùng một trạng thái trên mọi màn hình mà không nhập lại công việc.
Non-goals theo proposal; đây là mở rộng tab Hồ sơ, không tạo một hệ quản lý hồ sơ độc lập.

## Decisions

### D1. Quan hệ một hồ sơ – nhiều cam kết

Bổ sung caseId nullable vào cam kết, FK tới bank_checklist_cases, ON DELETE SET NULL và index
(profile_id, case_id). Một cam kết tối đa một hồ sơ để tránh diễn giải một lần hoàn thành cho nhiều
hồ sơ. Không tạo bảng task song song. sourceConversationId giữ nguyên ý nghĩa nguồn hội thoại.
Migration mới lấy số tiếp theo lúc triển khai, không sửa migration đã phát hành. Record cũ có caseId=null.

Main lấy profile từ phiên hiện tại; kiểm tra cả commitment lẫn case thuộc profile đó. Repository
kiểm tra quan hệ cùng profile trong transaction để không phụ thuộc riêng UI. Gắn/gỡ/chuyển liên kết
và lưu nội dung là một transaction: lỗi thì rollback toàn bộ. Chuyển liên kết phải hiển thị hồ sơ
cũ/mới trước khi lưu; không đổi status, dueAt hay checkInAt như side effect.

### D2. Dữ liệu nghiệp vụ không mất nhãn khi gỡ liên kết

Thêm dataScope với giá trị standard/internal_only; dữ liệu cũ là standard. Tạo từ hồ sơ hoặc lần
đầu gắn hồ sơ nâng thành internal_only trong cùng transaction. Không hạ nhãn khi gỡ/chuyển liên kết
hay xoá hồ sơ: title/nextAction có thể vẫn chứa nội dung nghiệp vụ. MVP không có thao tác hạ nhãn.
Mọi đường context model, tóm tắt, tool result và check-in có sử dụng LLM phải lọc trước khi gọi
provider ngoài; kiểm tra lại tại ranh giới gửi. Không bổ sung tool ghi mới trong change này.

### D3. Giao diện dùng dữ liệu gốc

Tab Hồ sơ bổ sung “Công việc của hồ sơ”: active/blocked/paused và vùng đã hoàn thành có thể mở ra.
Dùng lại editor cam kết, thứ tự xác định theo trạng thái, mốc gần nhất, updatedAt và id để phá hoà.
Nút “Thêm cam kết” mở bản nháp có caseId cố định; người dùng nhập title, nextAction và mốc thời gian.
Không tự sao chép finding thành task. Nút “Gắn cam kết có sẵn” chỉ chọn record cùng profile, hiển
thị liên kết hiện tại; lưu xong phản ánh ở cả hồ sơ cũ và mới. Hoàn thành/mở lại dùng lifecycle cũ.
Không tự suy ra hồ sơ hoàn tất khi hết cam kết mở, không suy ra cam kết hoàn tất khi checklist đạt.

### D4. Hôm nay là điểm vào, không là bộ máy tự thực thi

Mỗi mục cam kết trên bản tin có hành động mở đúng commitmentId và, khi được phép, mở đúng caseId.
Giữ nhóm/thứ tự từ daily-briefing, không nhân đôi item vì có hồ sơ và không thêm nguồn việc mới.
Tổng số việc vẫn đếm theo commitmentId. Check-in giữ vòng đời riêng; chỉ mở hồ sơ không đánh dấu
acted, hoàn thành hay bỏ qua nhắc việc. Các vùng Today khác có thể tham chiếu cùng cam kết như hiện tại.
Navigation giữ origin, nhóm đang mở và scroll trong bộ nhớ; không thêm nội dung hồ sơ vào URL ngoài.
ID cũ/không còn quyền trả trạng thái không khả dụng và đường quay lại, không chọn hồ sơ khác thay thế.

### D5. Cache và kết quả bất đồng bộ

Sau mutation thành công, invalidation phần projection cục bộ làm mới Today, Goals và workspace.
Tái dùng snapshot Redmine còn hiệu lực; tách cache nguồn khỏi projection nếu cần. Refresh chủ động
và đổi ngày vẫn theo hợp đồng hiện có. Tóm tắt cũ bị bỏ khi dữ liệu đầu vào đổi; chỉ tạo lại theo
cài đặt đã có và cổng provider. Dùng revision/generation để response cũ không ghi đè trạng thái mới.
Lỗi nguồn hồ sơ không che phần cam kết/Redmine còn dùng được và không giả thành danh sách rỗng.

### D6. Feature gate và xóa

Khi baWorkbench tắt, cam kết vẫn được quản lý như trước nhưng mọi màn hình phải bỏ metadata/liên kết
hồ sơ và main chặn truy vấn/mutation quan hệ. Nhãn internal_only vẫn hiệu lực. Không tự xóa liên kết.
Bật lại cho phép truy xuất quan hệ sau kiểm quyền. Khi xóa hồ sơ, màn xác nhận giải thích cam kết
được giữ lại; FK gỡ liên kết nguyên tử, không đổi lifecycle, lịch nhắc hay dataScope. Purge profile
xóa cả hồ sơ/cam kết theo contract hiện có và dọn cache. Xóa cam kết không xóa hồ sơ/checklist.

## Risks / Trade-offs

- Nhãn internal_only bền vững có thể làm ít cam kết xuất hiện trong context provider ngoài hơn;
  ưu tiên bảo vệ nội dung đã từng gắn với hồ sơ, UI giải thích giới hạn này.
- Cache nguồn và projection cần phân tách cẩn thận để mutation cục bộ không gây tải Redmine.
- Một hồ sơ/cam kết chỉ thuộc một profile; không đưa owner/assignee hay cơ chế chia sẻ vào MVP.
- Các quyết định trên là phạm vi đề xuất của change, chưa phải tính năng đã triển khai.

## Verification

Repository: migrate DB cũ, FK/index, transaction rollback, ownership, mã hóa, xóa/purge.
Service/IPC: feature gate, dữ liệu sai schema, provider filtering, cache revision và lỗi từng nguồn.
UI/E2E: tạo hồ sơ → tạo cam kết → Hôm nay → mở đúng hồ sơ → hoàn thành → mở lại;
chuyển/gỡ liên kết, xóa hồ sơ, policy đổi, response về muộn và restart.
Chạy targeted tests rồi pnpm verify, build và E2E phù hợp ở giai đoạn triển khai.
