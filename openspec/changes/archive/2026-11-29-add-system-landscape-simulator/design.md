## Context

BA workbench (`add-ba-workbench`, ADR 0010) đã dựng một vòng khép kín cho nghiệp vụ: logic thuần
trong `packages/ba-kit`, bảng tiền tố `ba_` mã hoá theo profile, IPC namespace `ba:*` có cổng cờ
`baWorkbench` (`ipc.ts:132`), và một đích UI **Nghiệp vụ** với bốn tab. Sơ đồ ở đó là phép chiếu ra
mã Mermaid dạng text (D8); quyết định "không dựng trình vẽ" được ghi rõ là cần ADR riêng nếu đổi.

Tính năng mới cần đúng thứ D8 tránh: một sơ đồ vẽ được, tương tác được. Người dùng đã chốt ba điều:
mô phỏng ở mức **bản đồ + luồng giao dịch**, dữ liệu do **người dùng tự khai node và liên kết**,
và **vẽ tương tác trong app**.

Ràng buộc có sẵn: CSP `default-src 'none'; script-src 'self'` (không tải gì từ mạng), renderer
React, chưa có thư viện vẽ đồ thị nào, `ba-kit` chỉ được phụ thuộc `zod` + `@nexa/shared-types`
(có test canh). Kiến trúc hệ thống của ngân hàng là thông tin nhạy cảm, nên nó đi chung đường mã
hoá với dữ liệu BA khác.

## Goals / Non-Goals

**Goals:**

- Người dùng khai báo node/cạnh và thấy chúng thành sơ đồ, kéo thả và lưu vị trí.
- Định nghĩa luồng giao dịch trên các cạnh và phát lại từng bước có tô sáng.
- Giữ nguyên các ranh giới D9 của BA workbench; không thêm dependency runtime nào.

**Non-Goals:**

- AI trích xuất kiến trúc từ tài liệu, hay tool `nexa_ba_*` cho sơ đồ.
- Nhánh lỗi, timeout, đảo giao dịch; tham số giao dịch; mô phỏng có trạng thái.
- Nhiều sơ đồ cho một profile; gắn sơ đồ vào hồ sơ/tài liệu.
- Tự dàn layout, zoom/pan, nhóm node lồng nhau, xuất Mermaid/draw.io/PNG.

## Decisions

### L1. Vẽ bằng SVG tự dựng, không thêm thư viện đồ thị

Sơ đồ là một `<svg>` do React render: node là `<g>` gồm hình chữ nhật bo góc + nhãn, cạnh là đường
thẳng nối tâm hai node, cắt ở viền hình chữ nhật, có đầu mũi tên và nhãn giao thức ở giữa. Nhiều
cạnh cùng cặp node được lệch song song theo chỉ số để không chồng nhau. Kéo thả dùng pointer events
trên node; vị trí là toạ độ trong khung 1600×1200. `viewBox` ôm theo vị trí đã lưu của các node
nên sơ đồ co vừa khung (tối thiểu 640px, hẹp hơn thì cuộn ngang).

Phương án đã cân nhắc:

- **React Flow (`@xyflow/react`)**: có sẵn kéo thả, zoom/pan, minimap. Đổi lại thêm một dependency
  UI lớn (DESIGN.md đòi quyết định tường minh), kéo theo CSS riêng phải hoà với token, và phần lớn
  tính năng của nó (zoom, minimap, handle) thuộc Non-Goals. Khi nào cần zoom/pan hoặc > 100 node thì
  xét lại.
- **Render Mermaid**: không kéo thả được, không lưu vị trí, tô sáng từng bước phải vẽ lại cả sơ đồ.
  Không đáp ứng "tương tác".
- **Canvas 2D**: phải tự làm hit-test, focus bàn phím và accessibility; SVG có sẵn những thứ đó qua
  DOM.

Với ≤ 100 node và ≤ 300 cạnh, SVG thuần vẽ nhẹ và test được bằng DOM. Quyết định này ghi thành ADR
0013, nêu rõ nó chỉ thay D8 cho sơ đồ kiến trúc; sơ đồ flow của tài liệu vẫn là Mermaid.

### L2. Mô hình và hàm thuần nằm trong `ba-kit`

`packages/ba-kit/src/landscape/` chứa:

- Zod schema `landscapeSchema = { nodes, edges, flows }` với giới hạn trong spec; `superRefine`
  kiểm toàn vẹn (cạnh trỏ tới node có thật, không tự nối, bước trỏ tới cạnh có thật, tên node/luồng
  không trùng không phân biệt hoa thường).
- Phép sửa thuần trả sơ đồ mới hoặc lỗi có mã: `addNode`, `updateNode`, `moveNode`, `removeNode`
  (trả danh sách cạnh sẽ xoá để UI hỏi xác nhận, và từ chối khi có luồng dùng), `addEdge`,
  `removeEdge`, các phép trên luồng/bước.
- `flowGaps(landscape, flow)`: chỉ số các bước không bắt đầu ở nơi bước trước kết thúc.
- `playbackFrame(landscape, flow, stepIndex)`: `{ edgeId, fromNodeId, toNodeId, activeNodeIds,
activeEdgeIds }` — nguồn/đích đã đảo theo chiều `response`.

Renderer chỉ được dùng entry không Zod (`electron.vite.config.ts` chỉ alias
`@nexa/shared-types/renderer` cho renderer), nên phần dùng chung tách ra `landscape/model.ts` (hằng
số, `isNameTaken`, `isSameConnection`) và renderer import qua `@nexa/ba-kit/landscape` gồm model,
type, phép sửa và phát lại. `landscapeSchema` dùng lại đúng các hàm đó và chỉ chạy ở main. eslint
chặn renderer import `@nexa/ba-kit` gốc.

### L3. Lưu cả sơ đồ thành một bản ghi mã hoá

Migration v16 thêm:

```sql
CREATE TABLE ba_landscapes (
  profile_id         TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  payload_ciphertext TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
```

Một hàng mỗi profile, payload là JSON của cả sơ đồ (kể cả vị trí). Phương án tách bảng
node/edge/flow như `ba_doc_items` bị loại: không có truy vấn nào cần từng node riêng, sơ đồ luôn
được đọc và vẽ trọn, và ghi một hàng là atomic sẵn — không cần transaction nhiều bảng. Với giới hạn
100/300/50, payload cỡ vài trăm KB là trần.

Id node/cạnh/luồng/bước do renderer sinh (`crypto.randomUUID()`), chỉ duy nhất trong sơ đồ.

### L4. IPC: đọc và ghi trọn sơ đồ

- `ba:landscape:get` → sơ đồ hiện tại hoặc sơ đồ rỗng.
- `ba:landscape:save` nhận cả sơ đồ, validate bằng `landscapeSchema`, ghi đè hàng của profile.

Cả hai đi qua cổng `baWorkbench` hiện có. Không có kênh cho từng phép sửa: phép sửa là hàm thuần ở
renderer, IPC chỉ là lưu trữ. Renderer lưu sau mỗi thay đổi có nghĩa (thêm/sửa/xoá) và sau khi thả
node khi kéo — không lưu trong lúc đang kéo. Lỗi lưu hiện toast và giữ trạng thái trên màn hình để
người dùng thử lại.

Một cửa sổ, một người dùng, nên không có kiểm phiên bản/xung đột.

### L5. UI: tab Kiến trúc

Sơ đồ ở trên, khung ngữ cảnh ở dưới (chỉ đặt cạnh nhau khi màn hình ≥ 1500px, vì sơ đồ cần bề ngang).
Khung đổi theo ngữ cảnh — chi tiết node/cạnh đang chọn,
danh sách luồng khi không chọn gì, hoặc khung phát lại khi đang phát.

- Thanh công cụ: "Thêm hệ thống", "Thêm kết nối" (chọn nguồn, đích qua hai `<select>` — không có
  thao tác kéo dây từ node, đỡ một chế độ tương tác). Luồng được chọn để phát từ danh sách luồng.
- Màu node theo nhóm dùng token màu sẵn có; mờ đi bằng `opacity`, tô sáng bằng viền + độ dày cạnh,
  không chỉ dựa vào màu.
- Node là phần tử focus được (`tabIndex=0`, `role="button"`, `aria-label` = tên + nhóm). Danh sách
  bước trong khung phát lại là biểu diễn tuyến tính của luồng cho trình đọc màn hình; bước hiện tại
  được công bố qua `aria-live="polite"`.
- Tự chạy dùng một `setTimeout` 2 s theo từng bước trong component, dừng khi rời tab, thoát phát lại, hoặc khi có
  thao tác thủ công. Hiệu ứng chuyển bước là CSS transition, tắt dưới `prefers-reduced-motion`.

Logic hiển thị không phụ thuộc React (toạ độ đầu mũi tên, lệch cạnh song song, chọn vị trí trống
cho node mới) nằm trong `landscape-ui.ts` có test, theo mẫu `ba-ui.ts`.

## Risks / Trade-offs

- [SVG tự dựng thiếu zoom/pan, sơ đồ lớn vượt khung] → khung vẽ có kích thước cố định theo
  `viewBox` và cuộn được; giới hạn 100 node. Khi người dùng thật chạm giới hạn, xét React Flow (ghi
  trong ADR 0013).
- [Cạnh thẳng cắt qua node khác khi sơ đồ dày] → chấp nhận ở v1; người dùng kéo node để gỡ.
- [Ghi đè cả sơ đồ mỗi lần sửa] → payload nhỏ, ghi SQLite cục bộ nhanh; không lưu khi đang kéo.
- [Mất dữ liệu nếu lưu thất bại rồi đóng app] → toast lỗi rõ ràng và trạng thái vẫn còn trên màn hình
  để thử lại; không thêm hàng đợi lưu (YAGNI).
- [Người dùng mong có sẵn kiến trúc mẫu] → đã chốt tự khai; trạng thái trống hướng dẫn thêm hệ thống
  đầu tiên.

## Migration Plan

Migration v16 chỉ thêm bảng, `down` xoá bảng. Tab chỉ hiện khi `baWorkbench` bật, nên tắt cờ là rút
tính năng mà không đụng dữ liệu.

## Open Questions

- Danh sách nhóm node (`channel | integration | core | payment | card | external | data | other`) có
  đủ với cách ngân hàng phân lớp hệ thống không? Đổi danh sách sau này cần migration dữ liệu JSON.
