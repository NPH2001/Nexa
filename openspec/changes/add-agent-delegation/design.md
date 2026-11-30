## Context

`ChatController.runTurn` dựng một `AgentRuntime` cho mỗi lượt, đọc agent của hội thoại và truyền
ba giá trị thuần (`agentInstructions`, `toolCeiling`, registry cục bộ). Tool cục bộ
(`LocalToolRegistry`) là đường sẵn có để thêm một tool chạy trong main process mà không đụng MCP.
Ràng buộc:

- **ADR 0009**: khối `tools` thuộc một tập hữu hạn, biết trước.
- **Confirmation Guard**: mọi tool ghi qua preview + xác nhận; tối đa một ghi mỗi lượt (B3).
- **Ranh giới provider** (D9, F2): memory, BA, tài liệu và hệ thống chỉ-nội-bộ lọc theo model.

## Goals / Non-Goals

**Goals:**
- Agent chính giao một việc cho agent đã liên kết và dùng kết quả trong cùng lượt.
- Lượt con không bao giờ có quyền rộng hơn agent cha hay agent con.
- Không mở ranh giới dữ liệu mới.

**Non-Goals:**
- Agent con ghi dữ liệu (tạo/sửa issue, cam kết…). Agent chính vẫn đề xuất ghi như cũ.
- Giao việc nhiều tầng, song song, hay chạy nền.
- Agent con dùng model riêng của nó.
- Giao việc trong kênh ChatGPT.

## Decisions

### D1. Liên kết lưu ở bảng riêng, một chiều

`agent_delegates(agent_id, delegate_id, PRIMARY KEY(agent_id, delegate_id))`, cả hai FK tới
`agents(id) ON DELETE CASCADE`. Xoá agent nào thì liên kết của nó biến mất, không cần dọn tay.
Repository ghi cả danh sách trong cùng transaction với `create/update`, kiểm tra mỗi id thuộc cùng
profile và khác chính agent đó. Agent đã archive vẫn giữ liên kết nhưng bị bỏ qua lúc chạy.

*Thay thế bị loại:* cột JSON trong `agents` — không có FK, xoá agent để lại id mồ côi.

### D2. Một tool cục bộ có schema cố định

`nexa_giao_viec_agent({ agent_id, task })`, `riskLevel = READ`. Tên, mô tả và JSON schema là hằng
số; danh sách agent (id, tên, dòng đầu hướng dẫn) nối vào khối hướng dẫn agent trong system prompt.
Nhờ vậy khối `tools` chỉ thêm một cờ bật/tắt (agent có liên kết hay không), không sinh prefix theo
dữ liệu người dùng. `agent_id` được kiểm tra lúc chạy, không đưa vào `enum` của schema.

*Thay thế bị loại:* `enum` id trong schema — mỗi bộ liên kết thành một prefix `tools` khác.

### D3. Lượt con chỉ đọc, trần là phần giao của hai agent

`delegationCeiling(parent, delegate)` (hàm thuần trong `tool-preset-selector.ts`):

1. Đổi mỗi trần về bản chỉ đọc: `all → all-read`, `<hệ>-full → <hệ>-read`.
2. Nếu cờ của một bên ⊆ bên kia thì lấy bên hẹp hơn.
3. Không bên nào chứa bên nào (hai hệ khác nhau) ⇒ `null` ⇒ từ chối giao việc.

Kết quả luôn là một preset có sẵn và không chứa cờ ghi nào, nên chốt trần lúc chạy trong
`executeToolCall` chặn mọi tool ghi MCP. Lượt con không có registry cục bộ (tool cam kết có ghi).
`requestConfirmation` của lượt con trả `cancelled` như lớp phòng thủ thứ hai. Vì lượt con không ghi
được, hạn mức một-ghi-mỗi-lượt của lượt cha không bị lách.

*Thay thế bị loại:* cho lượt con ghi qua cùng guard — cần chia sẻ bộ đếm ghi giữa hai runtime và
người dùng nhận hộp xác nhận từ một agent họ không trực tiếp nói chuyện.

### D4. Cùng model, không lịch sử, không memory

Lượt con dùng đúng model và provider của lượt cha, nên mọi bộ lọc provider giữ nguyên nghĩa.
History của lượt con chỉ có một message `user` là `task` do agent chính viết. Không nạp memory,
cam kết, tri thức BA hay tài liệu: những gì agent con cần, agent chính phải viết vào `task`.
Bộ chọn preset theo ngữ cảnh chạy trên `task` như một câu hỏi bình thường rồi kẹp vào trần ở D3.

### D5. Ghi nhận và hiển thị qua sink của lượt cha

Lượt con dùng cùng `ToolCallSink`: lời gọi tool của nó gắn vào message assistant của lượt cha,
và nhãn `internal_only` của hội thoại vẫn được đặt nếu agent con đọc Outlook/Teams/SDP. Sự kiện
`tool-status` được chuyển lên UI; `text-delta` của lượt con bị bỏ (kết quả đi qua tool result).

### D6. Giới hạn

Độ sâu 1 (lượt con không có tool giao việc ⇒ không vòng lặp). Tối đa 3 lần giao mỗi lượt cha,
đếm trong registry dựng theo lượt. Kết quả cắt ở 8000 ký tự, đánh dấu `incomplete`. Lượt con dùng
chung `AbortSignal` nên bấm Huỷ dừng cả hai.

### D7. Ghép ở main process

`delegation-tools.ts` nhận danh sách agent liên kết và một hàm `runDelegate(agent, task)`; nó không
biết `AgentRuntime`. `ChatController` cung cấp `runDelegate` bằng cách dựng một `AgentRuntime` con
từ cùng deps. Runtime không biết khái niệm "giao việc".

## Risks / Trade-offs

- **[Agent con chỉ đọc là hạn chế]** → Chủ ý cho bản đầu; agent chính nhận kết quả và đề xuất ghi
  qua đúng luồng xác nhận.
- **[Chi phí token tăng]** → Tối đa 3 lần giao mỗi lượt, mỗi lượt con chịu `maxToolIterations`.
- **[Prompt injection qua kết quả agent con]** → Kết quả là dữ liệu đã rào bằng `fenceToolData`,
  như mọi tool result.
- **[Hai agent khác hệ không giao được]** → Trả lỗi rõ cho model để nó báo người dùng.

## Migration Plan

Migration v19 chỉ thêm bảng. Rollback: `DROP TABLE agent_delegates`.
