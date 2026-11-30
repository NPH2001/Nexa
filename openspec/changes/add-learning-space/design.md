## Context

Nexa đã có đủ các khối dựng chính:

- `openOneShotModel` + `stripJsonFence`: job gọi model một lần, bắt buộc khai báo phạm vi dữ liệu.
  BA extraction dùng mẫu này, kèm retry theo schema.
- `file:pick` → `documents.process`: trích text từ file người dùng chọn, giải phóng handle ngay sau đó.
- Tool đọc Confluence/XWiki qua `mcpRouter`. Tri thức BA đã `confirmed` có `listForContext`.
- Cờ tính năng có `forcedFeatures`; mẫu chặn IPC khi cờ tắt giống `ba:*` và `startupTask:*`.

Ràng buộc:

- **Ranh giới provider:** tri thức BA không bao giờ ra ngoài (D6); tài liệu đi qua cổng riêng
  (§11.2); job một lần phải khai báo `internal_only` hoặc `public` (K1).
- **DESIGN.md:** tránh tạo cảm giác phụ thuộc cảm xúc và tránh "điểm tin cậy" mờ; mọi đề xuất phải
  bỏ qua được.

## Goals / Non-Goals

**Goals:**
- Từ một chủ đề và nguồn đã chọn, có lộ trình bài học kèm thẻ ôn để người dùng duyệt rồi lưu.
- Ôn tập giãn cách xác định: cùng lịch sử chấm thì cùng lịch ôn.
- Biết nguồn gốc của mọi bài; nhận ra ngay bài nào chưa được đối chiếu với nguồn.

**Non-Goals:**
- Model chấm câu trả lời tự do, hoặc ra đề thi có điểm số.
- Chuỗi ngày liên tiếp, huy hiệu, bảng xếp hạng.
- Chia sẻ lộ trình giữa người dùng, hoặc xuất/nhập.
- Tự theo dõi thay đổi của trang wiki để soạn lại bài.
- Thông báo hệ điều hành riêng cho lịch ôn (dùng dòng trên Hôm nay).
- Tool tự học trong chat.

## Decisions

### D1. Package thuần `packages/learning`

Gồm schema Zod cho đầu ra model, hàm dựng prompt, `scheduleReview`, `computeProgress` và
`learningDataScope`. Package không biết SQLite hay IPC, nên mọi quy tắc đều test được mà không cần
Electron. Cùng cách tách với `ba-kit` và `daily-briefing`.

### D2. Lưu trữ: bốn bảng, nội dung mã hoá

- `learning_paths`: `id`, `profile_id`, `title_ct`, `goal_ct`, `data_scope`
  (`standard` | `internal_only`), `status` (`active` | `archived`), thời điểm.
- `learning_sources`: `id`, `path_id`, `kind` (`document` | `wiki_page` | `ba_knowledge` | `topic`),
  `label_ct`, `content_ct` (ảnh chụp text, tối đa 60 000 ký tự), `ref_ct`.
- `learning_lessons`: `id`, `path_id`, `position`, `title_ct`, `body_ct`, `source_ids_json`,
  `unverified` (bool), `completed_at`.
- `learning_cards`: `id`, `path_id`, `lesson_id`, `question_ct`, `answer_ct`, `interval_days`,
  `ease`, `reps`, `lapses`, `due_at`, `last_reviewed_at`, `suspended`.

Mọi FK `ON DELETE CASCADE` theo profile → lộ trình → nguồn/bài/thẻ. Lưu **ảnh chụp** text nguồn chứ
không lưu link sống: soạn lại bài thì dùng lại được, và bài không đổi nghĩa khi wiki bị sửa. Theo
§8.1, không lưu bản sao file — chỉ lưu text đã trích, và chỉ khi `storeExtractedText` bật. Nếu
`storeExtractedText` tắt thì nguồn tài liệu chỉ dùng cho lần soạn hiện tại; nút "Soạn lại" yêu cầu
chọn lại file.

### D3. Phạm vi dữ liệu theo nguồn, một chiều

`learningDataScope(sources)`:
- Có `wiki_page` hoặc `ba_knowledge` ⇒ `internal_only`.
- Ngược lại ⇒ `standard`.

`data_scope` của lộ trình chỉ nâng lên, không hạ xuống, cùng lập trường với `conversations.data_scope`
và `commitments.data_scope`.

Khi soạn bài:
- `internal_only` ⇒ `openOneShotModel(..., 'internal_only')`.
- Có `document` ⇒ thêm `assertModelMayReceiveDocuments` trên model đã chọn.
- Chỉ có `topic` ⇒ `public`.

Không có đường nào để renderer tự chọn phạm vi.

### D4. Soạn bài là bản nháp, người dùng lưu

`learning:generate` trả về bản nháp (bài + thẻ) mà không ghi gì. `learning:save` lưu bản nháp đã
được người dùng sửa hoặc bỏ bớt. Model đề xuất; người dùng là người ghi. Cùng tinh thần với
"không tự ghi memory" và "tri thức BA chỉ `confirmed` khi người dùng xác nhận".

Schema đầu ra:

```
{ lessons: [{ title, body, keyPoints[], sourceRefs[] }],
  cards:   [{ lessonIndex, question, answer }] }
```

Giới hạn:
- tối đa 12 bài, mỗi bài tối đa 4000 ký tự;
- tối đa 5 thẻ mỗi bài;
- `sourceRefs` phải là id nguồn có trong request.

Bài có `sourceRefs` rỗng, hoặc lộ trình chỉ có nguồn `topic`, thì `unverified = true` và UI ghi
"Model soạn — chưa đối chiếu nguồn".

Retry tối đa 3 lần khi sai schema. Thông báo lỗi gửi lại model chỉ chứa đường dẫn trường và mã lỗi,
giống `BaExtractionJob`. Text nguồn quá dài được cắt theo section, và việc cắt được nói ra trong bản nháp.

### D5. Đọc wiki: tham số do main dựng

Người dùng dán URL hoặc id trang. Main tách lấy `page_id` (Confluence) hoặc tham chiếu tài liệu
(XWiki) bằng parser cố định, rồi gọi đúng một tool đọc (`confluence_get_page` / `xwiki_get_document`)
qua `mcpRouter`. Nếu host không khớp kết nối đã cấu hình thì từ chối. Không có tool ghi nào được gọi.
Trang không đọc được thì nói rõ lý do và không thêm nguồn rỗng.

### D6. Lịch ôn: hàm thuần, kiểu SM-2 rút gọn

`scheduleReview(card, grade, now)`, với `grade ∈ again | hard | good | easy`:

- `again`: `interval = 0` (ôn lại trong phiên), `lapses + 1`, `ease − 0.2`.
- `hard`: `interval × 1.2`, `ease − 0.15`.
- `good`: `interval × ease`.
- `easy`: `interval × ease × 1.3`, `ease + 0.15`.

`ease` bị kẹp trong `[1.3, 2.8]`. Lần đầu: `good` = 1 ngày, `easy` = 3 ngày. `due_at` tính theo ngày
địa phương của máy. Thẻ "đã vững" là thẻ có `interval ≥ 21` ngày.

*Thay thế bị loại:* FSRS — chính xác hơn nhưng cần tham số huấn luyện. Không hợp với YAGNI ở bản đầu.

### D7. Tiến độ và Hôm nay

`computeProgress(path)` trả về:
- số bài đã học trên tổng số,
- số thẻ đến hạn hôm nay,
- số thẻ đã vững trên tổng số.

Hôm nay có một dòng "Ôn tập hôm nay: N thẻ" và nút mở phiên ôn. Dòng chỉ hiện khi cờ bật và
N > 0. Dòng chỉ chứa số, không chứa nội dung thẻ. Thứ tự các khu khác trên Hôm nay không đổi.

## Risks / Trade-offs

- **[Model soạn sai kiến thức]** → Mọi bài trích nguồn. Bài không có nguồn được gắn nhãn
  "chưa đối chiếu". Người dùng duyệt bản nháp trước khi lưu.
- **[Rò dữ liệu nội bộ qua chủ đề do người dùng gõ]** → Chủ đề là văn bản người dùng tự viết.
  Ô nhập có dòng nhắc không dán nội dung nội bộ vào chủ đề, mà thêm nó làm nguồn.
- **[Text nguồn lớn tốn token]** → Trần 60 000 ký tự mỗi nguồn, tối đa 5 nguồn mỗi lộ trình.
  Soạn bài chỉ chạy khi người dùng bấm.
- **[`storeExtractedText` tắt làm mất khả năng soạn lại]** → Chấp nhận. UI nói rõ lý do và yêu cầu
  chọn lại file.

## Migration Plan

Một migration mới chỉ thêm bảng: v19 `learning-space` trên nhánh này. `add-agent-delegation` cũng
dùng v19, nên nhánh nào merge sau phải đánh lại số (v20). Rollback bằng `DROP TABLE` theo thứ tự
ngược.

Lệch nhỏ so với D2 lúc triển khai: tên, mục tiêu, nội dung nguồn, bài và thẻ nằm chung một cột
`payload_ciphertext` mỗi bảng (giống `startup_tasks`) thay vì từng cột `*_ct`; `status` của lộ trình
là `archived_at` có thể rỗng. `learning:save` mang tên `learning:saveDraft`.

## Open Questions

- Có cần giới hạn số lộ trình mỗi profile không (ví dụ 20)? Bản nháp tạm đặt 20, theo mẫu trần của
  công việc tự động.
- Lộ trình có nên liên kết được với một cam kết trong Mục tiêu không? Tạm để ngoài phạm vi; nếu cần,
  thêm sau bằng cột nullable.
