## Why

Ba màn **Mục tiêu**, **Agent** và **Nexa nhớ** đều mở ra bằng một form tạo mới chiếm gần hết màn hình đầu. Danh sách — thứ người dùng quay lại để xem hằng ngày — bị đẩy xuống dưới. Với người đã có dữ liệu, việc thường làm nhất là xem và cập nhật, còn tạo mới thì thỉnh thoảng mới cần. Ngoài ra, thẻ cam kết hiện một lưới năm trường, mà phần lớn là "Chưa đặt" hoặc "Không gắn hội thoại".

## What Changes

- Trên Mục tiêu, Agent và Nexa nhớ, **danh sách lên đầu**. Form tạo mới bị thu lại sau nút "Tạo cam kết mới" / "Tạo agent mới" / "Thêm ghi nhớ" ở đầu trang.
- Form tự mở khi danh sách đang trống, vì lúc đó tạo mới là việc duy nhất có nghĩa, và khi người dùng bấm "Sửa" một mục. Form đóng lại sau khi lưu thành công.
- Đóng form không làm mất bản nháp đang gõ; mở lại sẽ thấy nguyên nội dung.
- Sau khi tạo hoặc lưu, focus chuyển tới mục vừa ghi trong danh sách, để người dùng thấy kết quả chứ không chỉ thấy toast.
- **Thẻ cam kết gọn lại**: hạn, check-in, hội thoại nguồn và hồ sơ gom thành một dòng thông tin, và chỉ hiện những trường đã đặt. Trường "Cập nhật" cũng nằm trong dòng đó.
- Mục **"Đã hoàn thành"** trên Mục tiêu thu gọn mặc định và hiện số lượng. Khi được điều hướng tới một cam kết đã hoàn thành, mục này tự mở.
- Không có thay đổi phá vỡ (**BREAKING**) nào.

## Capabilities

### New Capabilities

- `list-first-editors`: quy tắc mở/đóng form tạo-sửa dùng chung cho ba màn, giữ bản nháp, focus sau khi lưu.
- `compact-commitment-card`: dòng thông tin gọn của thẻ cam kết và mục "Đã hoàn thành" thu gọn.

### Modified Capabilities

<!-- Không có: openspec/specs/ đang trống. Không đổi hành vi lưu, xác nhận hay dữ liệu của
     add-commitment-engine, add-custom-agents, add-memory. -->

## Impact

- Renderer: `components/GoalPanel.tsx`, `components/AgentsView.tsx`, `components/MemoryPanel.tsx`, `components/commitment-ui.ts` (+ test), file thuần mới `components/editor-disclosure-ui.ts` (+ test), `styles.css`.
- `CommitmentEditor` và `CaseCommitmentsSection` (vùng "Công việc của hồ sơ") giữ nguyên.
- E2E: mọi bước tạo cam kết, agent hoặc ghi nhớ trên profile đã có dữ liệu phải bấm nút mở form trước.
- `DESIGN.md`: mục Components và Interaction states.
- Không thêm dependency, không đổi IPC, schema hay dữ liệu.
