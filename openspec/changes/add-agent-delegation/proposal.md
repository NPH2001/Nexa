## Why

Agent tuỳ biến (`add-custom-agents`) hiện đứng riêng lẻ: mỗi hội thoại một agent, agent không gọi
được agent khác. Người dùng đã tạo agent chuyên trách (ví dụ "Tra cứu Redmine", "Đọc XWiki") vẫn
phải tự chuyển hội thoại và chép kết quả qua lại. Change này cho phép **liên kết** agent: agent
chính giao một việc cụ thể cho agent chuyên trách và nhận lại kết quả ngay trong lượt chat.

## What Changes

- Mỗi agent có thêm danh sách **agent được giao việc** (`delegateIds`). Người dùng chọn danh sách
  này ở màn hình Agent. Liên kết một chiều, chỉ trong cùng profile, không tự trỏ về chính mình.
- Migration v19: bảng `agent_delegates(agent_id, delegate_id)`, cả hai FK `ON DELETE CASCADE`.
- Khi hội thoại gắn một agent có agent liên kết, model thấy thêm một tool cục bộ cố định
  `nexa_giao_viec_agent` (schema và mô tả không đổi). Danh sách agent liên kết nằm trong khối
  hướng dẫn agent của system prompt.
- Agent được giao việc chạy một lượt con:
  - **cùng model** với lượt cha,
  - **chỉ đọc**, với trần tool là phần giao (chỉ đọc) giữa trần của hai agent,
  - **không có tool cục bộ** và không giao tiếp được nữa (độ sâu 1),
  - chỉ nhận đoạn mô tả việc do agent chính viết, không nhận lịch sử hội thoại hay memory.
- Kết quả của agent con quay về agent chính dưới dạng tool result đã rào (`fenceToolData`).
  Mọi lời gọi tool của agent con được ghi vào cùng message assistant và hiện trên UI.
- Mỗi lượt giao việc tối đa 3 lần.
- Lượt chat qua ChatGPT (kênh văn bản thuần, ADR 0014) không có giao việc.

Không có thay đổi breaking: agent không có liên kết chạy đúng như hiện nay.

## Capabilities

### New Capabilities

- `agent-delegation`: cấu hình liên kết giữa các agent, tool giao việc, ràng buộc quyền và ranh
  giới dữ liệu của lượt con.

### Modified Capabilities

Không có. Trần tool, Confirmation Guard và lọc provider của `custom-agents` giữ nguyên; lượt con
chỉ áp thêm giới hạn chặt hơn.

## Impact

- `packages/shared-types`: `Agent.delegateIds`, schema IPC `agent:create/update`.
- `packages/local-store`: migration v19, `AgentRepository` đọc/ghi liên kết.
- `packages/agent-runtime`: hàm thuần `delegationCeiling(parent, delegate)`.
- `apps/desktop/src/main`: `delegation-tools.ts` (mới), `chat-controller.ts`, `ipc.ts`.
- `apps/desktop/src/renderer`: `AgentsView` thêm chọn agent liên kết.
- Không thêm dependency. Tập prefix `tools` khả dĩ chỉ thêm một cờ bật/tắt cho một tool có schema
  cố định (ADR 0009).
