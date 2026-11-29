# Phản biện trục 5 — Chất lượng test

- Ngày: 2026-11-29 · Nhánh: `feat/connect-m365-sdp` (sau commit `2d32189`)
- Phạm vi: test có bắt được lỗi ở những chỗ quan trọng nhất không — không phải tỉ lệ coverage.
- Cách làm: coverage (v8) để tìm vùng chưa có test chạy qua, rồi viết test thuộc tính (property
  test) cho bất biến an toàn quan trọng nhất của vùng đó.
- Trạng thái: **T1 (cả bước 3) và T2 đã sửa** (2026-11-29, có test hợp đồng).

## Tóm tắt

| #   | Mức | Phát hiện                                                                             |
| --- | --- | ------------------------------------------------------------------------------------- |
| T1  | ✅  | 12/40 tool ghi Atlassian gửi đi trường mà hộp thoại xác nhận **không hiện**           |
| T2  | ✅  | Lớp chặn mạng thứ hai của renderer (`onBeforeRequest`) không có test nào đỏ nếu bị gỡ |
| T3  | ⚪  | Coverage tổng 81% dòng / 68% nhánh; vùng 0% là composition root — chấp nhận được      |

## T1 ✅ Preview không hiện đủ dữ liệu sắp gửi

### Bất biến

ADR 0007 gắn approval với `payload_hash` của đúng payload sắp gửi. Nhưng người dùng không đọc
hash — họ đọc **preview**. `ToolPreview.payloadFields` ghi rõ "Mục 4: dữ liệu sẽ được gửi", và
`ConfirmationDialog.tsx` chỉ hiện preview. Trường nào không có trong preview thì người dùng duyệt
mà không thấy. Với prompt injection trong ticket, mail hay trang wiki (T12, T22 của threat model),
hộp thoại xác nhận là hàng rào cuối cùng — nó chỉ có tác dụng nếu nói đủ.

### Cách kiểm

`tests/preview-completeness.test.ts` sinh input hợp lệ từ chính schema Zod của mỗi tool ghi
(53 tool: Jira, Confluence, Redmine, XWiki, Outlook, Teams, SDP). Mỗi chuỗi là một canary duy
nhất; test đòi mọi canary còn trong payload phải xuất hiện trong preview. Tool có `prepareWrite`
được kiểm trên payload đã chuẩn bị. Một ngoại lệ có ghi lý do: `chat_id` của Teams — preview hiện
tên chat và thành viên mà Nexa **đọc được** từ id đó (cùng nguyên tắc A1).

Kết quả: Redmine, XWiki, Outlook, Teams, SDP đạt hết. **12 tool Atlassian không đạt:**

| Tool                                   | Mức rủi ro | Trường bị ẩn                                                | Tác động                                                                    |
| -------------------------------------- | ---------- | ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| `confluence_upload_attachment`         | WRITE_LOW  | `file_path`, `content_base64`, `comment`                    | **Xem dưới** — đọc file bất kỳ trên máy người dùng rồi upload               |
| `jira_transition_issue`                | WRITE_HIGH | `fields`                                                    | Chuyển trạng thái kèm sửa trường tuỳ ý; preview chỉ nói "chuyển trạng thái" |
| `jira_create_customer_request`         | WRITE_LOW  | `raise_on_behalf_of`, `request_participants`, `attachments` | Tạo yêu cầu **nhân danh người khác**; thêm người xem yêu cầu                |
| `jira_create_issue_link`               | WRITE_LOW  | `comment`, `comment_visibility`                             | Đăng bình luận lên issue mà người dùng không đọc được nội dung              |
| `jira_edit_comment`                    | WRITE_LOW  | `visibility`                                                | Đổi ai được xem bình luận                                                   |
| `confluence_update_page`               | WRITE_HIGH | `parent_id`, `version_comment`                              | Sửa trang **và chuyển nó sang cây khác** — quyền thừa kế của trang đổi theo |
| `jira_update_proforma_form_answers`    | WRITE_LOW  | `answers`                                                   | Nội dung câu trả lời form không hiện                                        |
| `confluence_create_page`               | WRITE_LOW  | `parent_id`, `emoji`                                        | Trang mới nằm dưới trang cha nào                                            |
| `confluence_create_page_from_template` | WRITE_LOW  | `parent_id`                                                 | Như trên                                                                    |
| `confluence_copy_page`                 | WRITE_LOW  | `destination_parent_id`                                     | Bản sao nằm ở đâu                                                           |
| `jira_add_worklog`                     | WRITE_LOW  | `started`, `original_estimate`, `remaining_estimate`        | Sửa ước lượng của issue                                                     |
| `confluence_upload_attachments`        | WRITE_LOW  | `comment`                                                   | Nhẹ                                                                         |

### `confluence_upload_attachment`: đường rò file cục bộ

MCP server Atlassian chạy cục bộ qua stdio, dưới tài khoản của người dùng (ADR 0004). `file_path`
là đường dẫn trên **máy người dùng**; server đọc file đó rồi upload. Preview hiện nhãn
`filename ?? file_path`. Nghĩa là khi model điền cả hai, người dùng thấy:

> Upload `bien-ban-hop.pdf` vào trang 123456

trong khi file thật được đọc là bất kỳ thứ gì tài khoản đó đọc được — tài liệu, khoá SSH, dữ liệu
trình duyệt. Một trang Confluence hay ticket có prompt injection là đủ để model đề xuất lời gọi
này; tool mặc định là `WRITE_LOW`.

Model **không có lý do chính đáng** để biết một đường dẫn cục bộ: luồng đính kèm của Nexa giữ
đường dẫn trong main process (T5 — "đường dẫn không rời main"). Mọi `file_path` model đưa ra hoặc
là đoán, hoặc là do nội dung bị chèn gợi ý. `confluence_upload_attachments` (số nhiều) **có** hiện
`file_paths`, nhưng cùng câu hỏi: model lấy đường dẫn ở đâu ra?

### Vì sao test hiện có không bắt được

Test preview hiện có viết theo ví dụ, cho từng tool một, và chỉ khẳng định thứ người viết nghĩ
tới. Coverage của `jira-write.ts` là **23% dòng** và `confluence-write.ts` là 37%: phần lớn
`buildPreview` chưa từng được gọi trong test. Không có test nào phát biểu bất biến chung cho cả
registry. Redmine, XWiki, Graph, SDP — viết sau — đều có test kiểu "mọi tool ghi đều…" và đều đạt.

### Hướng sửa đề xuất

1. **Bỏ `file_path` khỏi `confluence_upload_attachment` và bỏ hẳn `confluence_upload_attachments`**
   (chỉ nhận đường dẫn). Chỉ giữ `content_base64` + `filename`, và preview hiện tên file, kích
   thước, và vài trăm ký tự đầu nếu là văn bản. Theo YAGNI: Nexa chưa có luồng nào đưa đường dẫn
   cho model.
2. **Lưới an toàn chung trong `agent-runtime`:** sau `buildPreview`, mọi trường của payload chưa
   xuất hiện trong preview được tự thêm vào mục "Dữ liệu khác sẽ gửi". Tool mới không thể quên
   trường nào; preview viết tay vẫn là chỗ trình bày đẹp. Test ở trên đổi thành kiểm lưới này.
3. Với 11 tool còn lại: lưới ở bước 2 là đủ để hết ẩn. `parent_id`/`destination_parent_id`/
   `raise_on_behalf_of` nên được hiện có nhãn rõ (và tên trang cha nếu đọc được) ngay trong preview
   viết tay, vì đó là thứ người dùng cần để quyết định.

### Đã sửa (bước 1 và 2)

- **Upload:** `confluence_upload_attachment` chỉ nhận `content_base64` + `filename` (đều bắt buộc).
  `file_path` model gửi bị Zod gạt khỏi payload — payload gửi đi là `parsed.data`. Preview hiện tên
  file, kích thước, 300 byte đầu dạng UTF-8 và bản base64 đầy đủ mở rộng được.
  `confluence_upload_attachments` không còn được đăng ký. Schema upstream còn xác nhận thêm:
  `filename` **bị bỏ qua** khi có `file_path` — preview cũ hiện một cái tên mà file thật không mang.
- **Lưới chung:** `withUnshownFields` (`packages/agent-runtime/src/preview-completeness.ts`) chạy
  ngay sau `buildPreview` ở runtime: mọi trường cấp đầu của payload có giá trị chuỗi không xuất
  hiện trong preview được thêm vào cuối với nhãn `Khác · <tên trường>`; dài thì cắt và mở rộng
  được. Không đụng payload hay `payloadHash`. Giới hạn đã biết: chỉ dò chuỗi — một boolean như
  `minor_edit` (không gửi thông báo) vẫn có thể không hiện.
- **Test:** `tests/preview-completeness.test.ts` giờ kiểm thứ người dùng thấy (preview qua lưới) —
  53/53 tool đạt. Test runtime khẳng định lưới được gắn vào hộp thoại và bản ghi tool call. Test
  đột biến: gỡ lời gọi lưới ⇒ test runtime đỏ; lưới thành no-op ⇒ 14 test đỏ.
- **Bước 3 (đã sửa):** tạo, tạo từ template, sao chép trang hiện "Nằm dưới trang cha" kèm tên trang
  cha đọc được (không đọc được thì nói thẳng "không đọc được tên trang"), và cảnh báo trang mới
  thừa hưởng quyền xem của trang cha. `confluence_update_page` có `parent_id` thì hiện "Chuyển sang
  trang cha" ở cả trường lẫn thay đổi, và cảnh báo quyền thừa hưởng đổi theo.
  `jira_create_customer_request` hiện "Tạo nhân danh người khác" và "Người tham gia", cảnh báo ghi
  rõ request được tạo NHÂN DANH ai, không phải tài khoản đang dùng. Test đột biến: helper tên trang
  chỉ trả ID ⇒ 5 test đỏ; bỏ chữ "NHÂN DANH" ⇒ 1 test đỏ.

## T2 ✅ Lớp chặn mạng thứ hai không được kiểm

`applySessionHardening` (`window.ts`) huỷ mọi request không cục bộ của renderer
(`onBeforeRequest`) — "lớp thứ hai khi CSP bị vô hiệu bởi một lỗi cấu hình". Unit test của
`window.ts` chỉ kiểm các helper (coverage 29%); E2E kiểm `fetch` từ renderer bị chặn, nhưng
`connect-src 'none'` của CSP đã chặn trước. Gỡ hẳn `onBeforeRequest` thì không test nào đỏ.

**Đề xuất:** tách điều kiện `isLocal` thành hàm thuần (`isLocalRendererRequest(url,
isDevelopment)`) và unit test nó, gồm cả `http://localhost.evil.example` ở chế độ dev.

**Đã sửa — và tìm thêm một lỗi thật:** điều kiện dev cũ là `url.startsWith('http://localhost')`,
nên `http://localhost.evil.example/` và `http://localhost@evil.example/` **lọt** ở chế độ dev. Giờ
`isLocalRendererRequest` parse URL và đòi đúng `http:` + host `localhost`, không có userinfo. Bản
production không bị ảnh hưởng (nhánh dev tắt). `applySessionHardening` được export để test gắn
session giả và gọi chính handler: gỡ handler hoặc cho mọi request qua ⇒ test đỏ; trả lại phép so
tiền tố cũ ⇒ 2 test đỏ.

## T3 ⚪ Số coverage

| Phạm vi                         | Dòng  | Nhánh | Ghi chú                                             |
| ------------------------------- | ----- | ----- | --------------------------------------------------- |
| Toàn bộ main + packages         | 81.4% | 68.3% |                                                     |
| `services.ts`, `index.ts`       | 0–7%  |       | Composition root — chỉ E2E chạy qua; chấp nhận được |
| `m365-msal.ts`                  | 0%    |       | Chỉ chạy trên Windows có broker WAM                 |
| `document-processor/runners.ts` | 3%    |       | Tiến trình con trích xuất; E2E phủ                  |

E2E (Linux + Windows) có trong CI, nhưng **không được chạy trong lượt phản biện này**.

## Những gì đã đứng vững

- Bảy kịch bản bắt buộc §17.2 của confirmation guard đều có test (`agent-runtime.test.ts`).
- Mọi bản sửa ở trục 1–4 đều qua test đột biến: tắt bản sửa thì đúng các test liên quan đỏ.
- `tests/wiring.test.ts` kiểm mối nối giữa các tầng mà unit test từng tầng không thấy.
- Test `it.fails` cho lỗi đã biết: lỗi được ghi lại bằng code chạy được, và tự báo khi đã sửa.
