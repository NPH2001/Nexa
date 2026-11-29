## Context

Cả ba màn đang có cùng một cấu trúc: header, rồi `<section className="panel">` chứa form, rồi danh sách. Mỗi màn tự giữ `draft` và `editingId`. Khi bấm "Sửa", màn đó nạp bản ghi vào `draft` và focus vào ô đầu tiên.

- Mục tiêu dùng `CommitmentEditor`. Component này cũng được dùng trong `CaseCommitmentsSection` và không đổi gì ở đây.
- Agent và Nexa nhớ viết form trực tiếp trong component.
- Nexa nhớ nằm trong Cài đặt. Việc có đưa nó thành mục điều hướng riêng hay không vẫn là câu hỏi mở trong `DESIGN.md`, và change này không trả lời câu hỏi đó.
- Thẻ cam kết hiện `<dl className="goal-meta">` với năm ô: Hạn, Check-in, Nguồn, Hồ sơ (khi có) và Cập nhật. Ô nào chưa có giá trị thì hiện "Chưa đặt" hoặc "Không gắn hội thoại".

## Goals / Non-Goals

**Goals:**

- Mở màn ra là thấy danh sách. Tạo mới cách một lần bấm.
- Một quy tắc mở/đóng chung cho cả ba màn, nằm ở một chỗ và test được.
- Thẻ cam kết ngắn hơn mà không giấu thông tin đã đặt.

**Non-Goals:**

- Không dùng modal hay ngăn kéo bên phải. Form vẫn mở tại chỗ ở đầu danh sách.
- Không ẩn nút Sửa/Hoàn thành/Xoá chờ người dùng rê chuột. Nút luôn hiện, đúng mục Responsive của `DESIGN.md`.
- Không đưa Nexa nhớ ra khỏi Cài đặt.
- Không đổi `CommitmentEditor`, validation, IPC hay luồng xác nhận.
- Không làm lại màn Hoạt động (đợt 4).

## Decisions

### D1. Form mở tại chỗ, không dùng modal

Form vẫn render ở vị trí cũ (đầu trang, trên danh sách), chỉ ẩn khi đóng. Nút ở header có `aria-expanded` và `aria-controls` trỏ vào section của form.

- _Phương án loại_: modal dùng `useModalDialog`. Form cam kết khá dài (6 trường, có ô hồ sơ), mà modal sẽ che mất danh sách người dùng đang đối chiếu khi sửa. Modal còn cần bẫy focus cho `<select>` và `<input type="datetime-local">`, mà các control này trên Windows mở popup riêng. Mở tại chỗ thì giữ được toàn bộ hành vi đã có.

### D2. Quy tắc mở/đóng là một hàm thuần dùng chung

`editor-disclosure-ui.ts`:

```ts
editorOpen({ requested, editing, listEmpty, loading }): boolean
// = editing || requested || (!loading && listEmpty)
```

- `requested`: người dùng bấm nút ở header. Mỗi màn giữ state này.
- `editing`: `editingId !== null`.
- `listEmpty`: danh sách **đang dùng** trống. Mục đã lưu trữ hoặc đã hoàn thành không tính, vì người dùng vẫn cần tạo mục đang dùng đầu tiên.
- Khi `listEmpty`, form luôn mở và không có nút đóng. Nút ở header bị ẩn, vì đóng một form mà ngay sau đó nó tự mở lại là vô nghĩa.

Ba màn giống nhau ở đây vì cùng một lý do nghiệp vụ ("danh sách trước, tạo khi cần"), nên dùng chung là đúng nguyên tắc DRY trong AGENTS.md. Chỉ hàm quyết định được chia sẻ, JSX thì mỗi màn tự viết.

### D3. Bản nháp sống qua việc đóng/mở

Đóng form chỉ đặt `requested = false`, không reset `draft`. Có hai việc vẫn thay `draft` như hôm nay: bấm "Sửa" một mục khác (nạp mục đó vào) và "Huỷ sửa" (về bản nháp trống). Bản nháp nằm trong state của component, nên rời màn là mất. Hành vi này giống hiện tại, và change này không thêm lưu bản nháp.

### D4. Sau khi lưu: đóng form, focus vào mục vừa ghi

Lưu thành công sẽ đặt `requested = false`, reset form (như hôm nay), rồi focus vào thẻ của mục vừa tạo hoặc sửa. Thẻ `<li>` cần `tabIndex={-1}` để focus được, và được cuộn vào giữa màn. Mục tiêu đã có cơ chế cuộn tới `commitment-<id>` cho điều hướng từ Hôm nay, nên tái dùng cơ chế đó.

- Cần id của bản ghi vừa tạo. Các API `create` hiện trả về bản ghi (`api.commitments.create`, `api.agents.create`, `api.memory.create`). Việc kiểm tra điều này nằm ở task 1.1. Nếu API nào không trả về, mục đó chỉ được focus vào danh sách và design được cập nhật lại.

### D5. Dòng thông tin của thẻ cam kết

Thêm hàm thuần `commitmentMetaItems(commitment, { source, caseTitle })` vào `commitment-ui.ts`, trả về danh sách `{ key, label, value }` **chỉ gồm những trường đã có giá trị**:

- `due`: "Hạn 28/11/2026"
- `checkIn`: "Check-in 02/12/2026 09:00"
- `source`: tên hội thoại, hoặc "Hội thoại nguồn đã bị xoá" khi id còn mà hội thoại mất. Đây là thông tin, không phải trường trống.
- `case`: chỉ có khi BA bật và cam kết có hồ sơ.
- `updated`: luôn có.

Danh sách này được render thành một dòng `muted small`, các mục cách nhau bằng " · ". Nguồn và hồ sơ vẫn là nút link như hiện nay. Bỏ `<dl className="goal-meta">`.

### D6. "Đã hoàn thành" thu gọn

Header của mục là một nút `aria-expanded` mang nhãn "Đã hoàn thành (n)". Mặc định mục đóng, và tự mở khi `focusCommitmentId` trỏ vào một cam kết đã hoàn thành. Điều kiện này chỉ xét lúc dựng màn: mỗi lần điều hướng tới Mục tiêu là màn được dựng mới. Hoàn thành một cam kết đang được điều hướng tới vì thế không tự mở mục này, đúng scenario "trạng thái mở/đóng không đổi". Khi `n = 0`, mục hiện như một tiêu đề với câu trống, không có nút.

## Risks / Trade-offs

- [Người dùng mới không thấy form nếu đã có một mục] → Nút ở header là primary và nằm cạnh tiêu đề trang. Kiểm tra bằng ảnh chụp ở 1280 và 620.
- [E2E đang tạo nhiều cam kết liên tiếp, ví dụ vòng lặp ở test check-in] → Thêm helper `openCreateForm(page, label)` trong `app.e2e.ts`, gọi được nhiều lần và không làm gì khi form đã mở.
- [Gom dòng thông tin làm mất câu "Chưa đặt" mà ai đó đang dựa vào] → Today và Goals vẫn nói về hạn qua nhãn attention ("Chưa đặt hạn", "Quá hạn…"). Phần meta chỉ bỏ những câu lặp lại nhãn đó.
- [Focus vào thẻ sau khi lưu có thể làm trình đọc màn hình đọc lại cả thẻ] → Đây là hành vi mong muốn: nó xác nhận kết quả là bản ghi nào, đúng mục Success trong `DESIGN.md`. Toast vẫn giữ nguyên.

## Open Questions

- Có đưa Nexa nhớ thành mục điều hướng riêng không? Vẫn để mở trong `DESIGN.md`. Change này chỉ làm list-first bên trong Cài đặt, nên quyết định sau không phải viết lại phần này.
