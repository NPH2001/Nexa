# ADR 0013 — Sơ đồ kiến trúc hệ thống vẽ bằng SVG tự dựng

**Trạng thái:** Đề xuất
**Ngày:** 2026-11-29

## Bối cảnh

Openspec `add-system-landscape-simulator` thêm tab **Kiến trúc** vào Nghiệp vụ: BA tự khai hệ thống
(node) và kết nối (cạnh), kéo thả để sắp xếp, rồi phát lại một luồng giao dịch từng bước có tô sáng.
Cần một sơ đồ vẽ được và tương tác được trong app.

`add-ba-workbench` D8 đã chốt "sơ đồ là phép chiếu ra text, không dựng trình vẽ" và nói rõ đổi quyết
định đó cần ADR riêng, vì thêm dependency UI là việc DESIGN.md đòi quyết định tường minh.

## Quyết định

1. **Sơ đồ kiến trúc là một `<svg>` do React render, không thêm thư viện nào.** Node là hình chữ nhật
   bo góc kèm nhãn; cạnh là đoạn thẳng cắt ở viền node, có đầu mũi tên; nhiều cạnh cùng cặp node được
   lệch song song. Kéo thả dùng pointer events; node focus được và dịch bằng phím mũi tên.
2. **`viewBox` ôm theo vị trí đã lưu của các node**, nên sơ đồ co vừa khung. SVG không nhỏ hơn 640px;
   khung hẹp hơn thì cuộn ngang. Không có zoom/pan.
3. **Hình học là hàm thuần** trong `landscape-ui.ts`; trạng thái tô sáng là hàm thuần trong
   `@nexa/ba-kit` (`playbackFrame`). Cả hai test được không cần DOM.
4. **Renderer dùng entry không Zod `@nexa/ba-kit/landscape`** (hằng số, type, phép sửa, phát lại).
   `landscapeSchema` chỉ chạy ở main khi nhận `ba:landscape:save`. eslint chặn renderer import
   `@nexa/ba-kit` gốc.
5. D8 **giữ nguyên** cho sơ đồ flow của tài liệu BA: nó vẫn là mã Mermaid dạng text.

## Phương án đã loại

- **React Flow (`@xyflow/react`)**: có sẵn zoom/pan/minimap, nhưng là dependency UI lớn kèm CSS riêng,
  và phần lớn tính năng của nó nằm ngoài phạm vi v1.
- **Render Mermaid**: không kéo thả, không lưu vị trí, tô sáng từng bước phải vẽ lại cả sơ đồ.
- **Canvas 2D**: phải tự làm hit-test, focus và accessibility mà SVG có sẵn qua DOM.

## Hệ quả

- Không có zoom/pan; giới hạn 100 node, 300 cạnh. Cạnh thẳng có thể cắt qua node khác khi sơ đồ dày —
  người dùng kéo node để gỡ.
- **Xét lại React Flow** khi người dùng thật chạm giới hạn 100 node, cần zoom/pan, hoặc cần cạnh có
  đường gấp.
