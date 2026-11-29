# Phản biện trục 2 — Mô hình quyền và thao tác không hoàn tác được

- Ngày: 2026-11-29 · Nhánh: `feat/connect-m365-sdp`
- Phạm vi: một lớp Confirmation Guard có đủ cho DESTRUCTIVE không; người dùng có thể xác nhận nhầm
  không; preview có đủ để người dùng thật sự kiểm tra không.
- Trạng thái: **A1–A5 đã sửa** (2026-11-29, có test hợp đồng). A6 là rủi ro đã chấp nhận: G1 được
  giữ nguyên sau phản biện trục 7 (P1).

## Bối cảnh

111 tool: 66 READ, 28 WRITE_LOW, 14 WRITE_HIGH, 3 DESTRUCTIVE (`jira_delete_issue`,
`confluence_delete_page`, `confluence_delete_attachment`). Từ G1 (2026-08-22), cả ba DESTRUCTIVE
**bật mặc định** (`jiraWorkflow`, `confluenceWriteHigh` = `true`) và chỉ được kiểm soát bằng cùng
cơ chế với WRITE_HIGH: một hộp thoại, một cú bấm.

Threat model tự ghi giả định 4: _"Người dùng đọc màn hình xác nhận. Toàn bộ cơ chế
user-in-the-loop dựa vào giả định này."_ Trục này hỏi: Nexa có cho người dùng **thứ để đọc** không.

## Tóm tắt

| #   | Mức | Phát hiện                                                                                      | Bằng chứng                          |
| --- | --- | ---------------------------------------------------------------------------------------------- | ----------------------------------- |
| A1  | ✅  | Preview xoá vĩnh viễn chỉ hiện ID thô — không có gì để đối chiếu                               | `mcp.test.ts` — 2 test `it.fails`   |
| A2  | ✅  | DESTRUCTIVE xác nhận y hệt WRITE_HIGH: một hộp thoại, một cú bấm                               | Đọc mã — cần chủ sản phẩm quyết     |
| A3  | ✅  | "Đã xác nhận" không gắn với người: renderer tự gọi `tool:approve` được                         | Đọc mã — trái giả định threat model |
| A4  | ✅  | Ghi đè trang Confluence không cho thấy bao nhiêu nội dung sẽ mất                               | Đọc mã                              |
| A5  | ✅  | Tạo hàng loạt: JSON không đọc được vẫn xác nhận được; một lần duyệt, không giới hạn số bản ghi | Đọc mã                              |
| A6  | ⚪  | Mặc định không nhất quán: gửi mail/Teams tắt, nhưng xoá Jira/Confluence và ghi SDP bật         | `settings.ts` — quyết định G1       |

## A1 🔴 Preview xoá vĩnh viễn chỉ hiện ID

`jira-write.ts` (`jira_delete_issue`) và `confluence-write.ts` (`confluence_delete_page`,
`confluence_delete_attachment`) dựng preview bằng `previewSimpleAction` từ chính input:

- `Xoá vĩnh viễn PRJ-9` — không có tiêu đề, trạng thái, người được giao.
- `Xoá vĩnh viễn trang 123456789` — không có tiêu đề trang, space, số trang con. Cảnh báo
  _"Trang con (nếu có) cũng bị ảnh hưởng"_ không nói có bao nhiêu.
- `Xoá vĩnh viễn attachment att…` — không có tên file, trang chứa nó.

Hệ quả: model đoán nhầm ID (lẫn hai trang trong cùng kết quả tìm kiếm), hay ID bị chèn qua nội
dung model đã đọc (trục 1), đều qua được bước xác nhận — vì người dùng không có gì để so.

Cơ chế sửa **đã có sẵn**: `PreviewContext.readTool`. `jira_update_issue` đọc issue để hiện
trước → sau; `confluence_update_page` đọc tiêu đề cũ; `outlook_reply_message` đọc mail gốc.

**Hướng sửa đề xuất:** preview xoá đọc đối tượng (`jira_get_issue`, `confluence_get_page` kèm số
trang con, attachment kèm tên file và trang chứa) và hiện tên của nó. **Không đọc được thì từ chối
dựng preview** (fail-closed) thay vì hiện ID trơn — với thao tác không hoàn tác, "không xác minh
được" phải là "không cho làm". Test `it.fails` trong `mcp.test.ts` khoá hai trường hợp đầu.

### Đã sửa

- `jira_delete_issue` đọc issue (`jira_get_issue`) và hiện tiêu đề + trạng thái;
  `confluence_delete_page` đọc trang (`confluence_get_page`, cả dạng phẳng lẫn dạng lồng
  `metadata` của `mcp-atlassian`) và hiện tiêu đề, space, số trang con ("ít nhất 50" khi nhiều).
- Không đọc được tên ⇒ preview ném `TOOL_TARGET_UNVERIFIED`: không mở hộp thoại, không gửi gì,
  model nhận lỗi. Số trang con là thông tin phụ — không đọc được thì nói thẳng, không chặn.

### Còn lại — cần chủ sản phẩm quyết

`confluence_delete_attachment` **chưa** hiện được tên file: không có tool nào đọc attachment theo
ID (chỉ có liệt kê theo trang), và thêm tham số `content_id` thì phải có cơ chế gỡ tham số trước
khi gửi MCP. Hiện preview nói thẳng "Nexa KHÔNG đọc được tên file của ID này". Áp đúng nguyên tắc
fail-closed thì tool này phải tắt — không tự làm vì G1 do chủ sản phẩm yêu cầu bật.

## A2 ✅ DESTRUCTIVE không có bước xác nhận mạnh hơn

`ConfirmationDialog.tsx` dùng chung cho mọi mức. Điểm tốt: focus mặc định ở **Huỷ** (Enter không
xác nhận nhầm), nhãn đúng §10.2, đếm ngược, khoá nút sau lần bấm đầu. Nhưng với ba tool xoá vĩnh
viễn, khác biệt duy nhất so với WRITE_HIGH là màu badge.

**Hướng sửa đề xuất** (chọn một — quyết định của chủ sản phẩm vì G1 do chủ sản phẩm yêu cầu):

1. Gõ lại khoá đối tượng (`PRJ-9`, tiêu đề trang) mới bật nút Xác nhận.
2. Hộp thoại native của main process (`dialog.showMessageBox`) — đồng thời giải A3.
3. Trả DESTRUCTIVE về trạng thái tắt mặc định (đảo G1 cho riêng ba tool này).

## A3 ✅ Xác nhận không gắn với người bấm

`tool:approve` (`ipc.ts:1208`) nhận `operationId` + `payloadHash`. Cả hai được main gửi **cho
renderer** trong sự kiện xác nhận. Guard kiểm tra hash, TTL, dùng-một-lần, đúng tool — tất cả đều
chứng minh "renderer đã thấy payload này", không chứng minh "người đã bấm". Không có độ trễ tối
thiểu, không có thao tác nào renderer không tự làm được.

Threat model coi renderer là **KHÔNG tin** ("coi như có thể bị chèn mã bất cứ lúc nào") và T2 chỉ
bảo vệ token khỏi renderer — không bảo vệ quyền duyệt. Xác suất renderer bị chèn mã hiện thấp (CSP
`script-src 'self'`, không HTML thô trong markdown), nhưng nếu xảy ra, mọi tool ghi kể cả xoá vĩnh
viễn đều tự duyệt được.

### Đã sửa (A2 và A3 cùng một thay đổi)

Với DESTRUCTIVE, `ChatController.approve` (nay async) mở **hộp thoại native của main**
(`destructive-confirm.ts`, `dialog.showMessageBox`) sau cú bấm ở renderer và **trước**
`guard.approve`. Nội dung dựng từ preview main đang giữ — tên đối tượng, hệ thống, tài khoản, cảnh
báo — không lấy gì từ renderer. Nút mặc định và nút Esc là **Huỷ**; chọn Huỷ thì huỷ hẳn (không
chờ hết hạn). WRITE_HIGH không bị hỏi thêm. Test đột biến: gỡ chốt này thì 2 test đỏ.

### Còn lại

- Chỉ phủ DESTRUCTIVE. WRITE_HIGH không hoàn tác được (gửi mail, chuyển trạng thái, ghi đè trang)
  vẫn chỉ cần renderer — mở rộng là quyết định đánh đổi giữa an toàn và số lần bị hỏi.
- Kẻ tấn công chạy được mã dưới tài khoản Windows của người dùng vẫn bấm được hộp thoại native —
  ngoài phạm vi, đúng giả định 1 của threat model.

## A4 ✅ Ghi đè trang Confluence không lượng hoá phần mất

`previewUpdatePage` (`confluence-write.ts:621`) đã đọc trang hiện tại nhưng chỉ lấy tiêu đề; nội
dung hiện là _"(nội dung mới sẽ ghi đè toàn bộ nội dung hiện tại)"_. Kiểu hỏng quen thuộc của
agent — "sửa một lỗi chính tả" nhưng gửi lại bản tóm tắt — không hiện ra. Hiện độ dài cũ → mới
(và cảnh báo khi giảm mạnh) gần như miễn phí vì trang đã được đọc.

**Đã sửa:** preview đọc cả nội dung trang cũ (`readConfluencePage`, dùng chung với
`summarizeConfluencePage` — cùng một tri thức "nội dung trang nằm ở đâu" cho mọi hình dạng
payload). Thay đổi "Nội dung (ghi đè toàn bộ)" hiện `N ký tự → M ký tự`; mất từ 50% độ dài trở lên
thì cảnh báo "nếu chỉ định sửa một đoạn, phần còn lại của trang sẽ mất". Chỉ là ước lượng: bản cũ
đọc dạng markdown, bản mới theo `content_format`. Không đọc được trang thì không so, và cảnh báo cũ
"không đọc được trang hiện tại" vẫn hiện.

## A5 ✅ Tạo hàng loạt

`jira_batch_create_issues` (WRITE_LOW): khi JSON không parse được, preview hiện dữ liệu thô và
**vẫn cho xác nhận** (`previewBatchCreateFromJsonArray`) — Nexa không hiểu payload nhưng MCP server
có thể hiểu khác. Một lần duyệt tạo được bao nhiêu issue cũng được, tới 32 000 ký tự JSON, và chỉ
tính là một write trong hạn mức một-write-mỗi-lượt. Đề xuất: không parse được thì từ chối; hiện số
bản ghi ở dòng hành động.

**Đã sửa:** `issues` của `jira_batch_create_issues` và `versions` của `jira_batch_create_versions`
phải là chuỗi JSON của một mảng object khác rỗng (`jsonObjectArrayText`); sai thì bị từ chối ở
validate, trước khi có hộp thoại — nhánh preview "JSON thô" đã gỡ. Số bản ghi đã có sẵn ở dòng hành
động. Chưa đặt trần số bản ghi mỗi lần duyệt: chưa có yêu cầu nào cho con số đó.

## A6 ⚪ Mặc định không nhất quán — rủi ro đã chấp nhận (G1)

`outlookSend`/`teamsSend` mặc định **tắt** với lý do rõ ràng (đến tay người nhận, không thu hồi
được). Cùng lý do đó áp cho xoá vĩnh viễn (`jiraWorkflow`, `confluenceWriteHigh`) và
`sdpWrite`/`sdpUpdate`, nhưng chúng mặc định **bật**. Không phải lỗi mã — đề nghị ghi lại vào
OPEN-QUESTIONS G1 để chủ sản phẩm và ATTT chốt một nguyên tắc chung.

## Những gì đã đứng vững

- `ConfirmationGuard`: hash trên payload đã validate; kiểm lại **toàn bộ** ở `consume()` trên
  payload thật sắp gửi; dùng một lần; TTL; tập `executing`/`completed` chống double-submit;
  `uncertain` không vào `completed`.
- `prepareWrite` chốt payload **trước** preview và được validate lại (Teams chốt thành viên).
- Một write mỗi lượt; trần tool của agent tuỳ biến chỉ thu hẹp, không nới được.
- Tool "download" (Jira/Confluence) trả base64, không ghi đĩa — không phải write trá hình.
- Mức rủi ro Redmine/XWiki/Graph/SDP hợp lý; không tìm thấy thao tác xoá nào bị xếp thấp.
