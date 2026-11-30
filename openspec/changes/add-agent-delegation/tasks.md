## 1. Lưu trữ và kiểu

- [x] 1.1 Thêm `delegateIds` vào `Agent` (`shared-types`) và schema `agent:create/update`
- [x] 1.2 Migration v19 `agent_delegates` (FK cascade cả hai chiều) + test migration
- [x] 1.3 `AgentRepository`: đọc `delegateIds`, ghi trong `create/update`, validate cùng profile và không tự trỏ + test

## 2. Runtime

- [x] 2.1 Hàm thuần `delegationCeiling(parent, delegate)` trong `tool-preset-selector.ts` + test

## 3. Main process

- [x] 3.1 `delegation-tools.ts`: tool `nexa_giao_viec_agent`, kiểm tra id, hạn mức 3 lần, cắt kết quả 8000 ký tự, khối liệt kê agent cho system prompt + test
- [x] 3.2 `ChatController`: dựng registry giao việc, `runDelegate` chạy `AgentRuntime` con (cùng model, chỉ đọc, không tool cục bộ, cùng sink và signal, bỏ `text-delta`) + test
- [x] 3.3 Không giao việc trong kênh ChatGPT

## 4. Renderer

- [x] 4.1 `AgentsView`: chọn agent được giao việc khi tạo/sửa agent

## 5. Kiểm tra

- [x] 5.1 `pnpm verify` sạch
