## Context

Nexa là app Electron chạy trên máy cá nhân. Đã có các khuôn mẫu cần dùng lại:

- **Bản tin Hôm nay** (`briefing-service.ts`, `briefing-summary.ts`): code chọn mục, model chỉ viết đoạn dẫn và không cầm quyết định; mỗi nguồn độc lập có timeout riêng.
- **`net.fetch`** (`services.ts` — `electronFetch`): đi qua stack mạng Chromium nên dùng proxy và kho CA của Windows.
- **`validateBaseUrl`** + `orgPolicy.allowedDomains`: cổng bắt buộc cho mọi URL ra ngoài.
- **SQLite mã hoá trường nhạy cảm** (`local-store`, migration hiện tại là 16).
- **Editor theo danh sách** (`list-first-editors`) và **mở link ngoài** (`external-links.ts`).

Chưa có: bộ parse XML, nguồn dữ liệu internet, cơ chế chạy việc khi khởi động.

## Goals / Non-Goals

**Goals:**
- Người dùng định nghĩa công việc "tổng hợp từ feed" chạy một lần/ngày lúc mở app.
- Kết quả xác định được (cùng feed + cùng ngày → cùng danh sách bài), model chỉ tóm tắt.
- Lỗi từng feed được cô lập và nói rõ.

**Non-Goals:**
- Lịch chạy tuỳ chỉnh (giờ cụ thể, hằng tuần), chạy khi app tắt, chạy nền định kỳ.
- Web search, cào trang HTML, đọc toàn văn bài viết.
- Công việc dùng nguồn khác (Redmine, M365…) hay gọi tool — có thể mở rộng sau bằng loại nguồn mới, chưa làm bây giờ.
- Lịch sử kết quả các ngày trước, thông báo hệ điều hành.

## Decisions

### D1. Package thuần `packages/startup-tasks` cho phần quyết định
Chứa: `parseFeed(xml) → FeedEntry[]` (RSS 2.0 + Atom), `selectEntries(entries, now, cap)` (lọc ngày hôm qua theo giờ máy, khử trùng link bỏ `utm_*`/fragment, sắp giảm dần, cắt 40), `isDue(lastRun, now)`. Không IO → test bằng fixture XML. Giống tách `packages/daily-briefing`.
*Thay thế:* để trong main — khó test và trộn IO với logic.

### D2. Parse XML bằng `fast-xml-parser`
Nhỏ, không phụ thuộc, không thực thi entity ngoài (tắt `processEntities` cho DTD). *Thay thế:* `rss-parser` tự fetch bằng `http` của Node (bỏ qua proxy/CA của `net.fetch`); regex tự viết thì giòn.

### D3. Chạy khi khởi động: tuần tự, sau `ready-to-show`, không timer
`StartupTaskService.runDueTasks()` được gọi một lần sau khi cửa sổ chính hiện. Lấy công việc bật, lọc `isDue`, chạy tuần tự (tối đa 5 công việc × ≤10 feed — không cần song song giữa công việc; feed trong một công việc tải song song). Trạng thái "đang chạy" giữ trong RAM và đẩy sang renderer qua event `startupTasks:changed`. Khoá theo id công việc để "Chạy lại" và lượt khởi động không chạy chồng.
`isDue`: không có lượt chạy, hoặc `localDate(lastRun.finishedAt) < today`, hoặc lượt hôm nay `failed`.

### D4. Tải feed
Fetch qua **session riêng của main** (`session.fromPartition('nexa-main-fetch')`), không qua `net.fetch` mặc định: `applySessionHardening` huỷ mọi request không cục bộ trên `defaultSession` để chặn renderer, và `net.fetch` mặc định đi qua đúng session đó (`net::ERR_BLOCKED_BY_CLIENT` — phát hiện khi chạy E2E). Session riêng vẫn là stack Chromium (CA và proxy của Windows), không lưu cookie xuống đĩa.

`AbortSignal.timeout(15s)`, header `Accept` cho RSS/Atom, đọc stream và huỷ khi vượt 2 MB (kiểm cả `content-length`). Redirect đặt `manual` và tự theo tối đa 3 chặng, mỗi chặng kiểm lại URL. `validateBaseUrl` cấm query (nó dành cho base URL kết nối), nên `validateFeedUrl` kiểm bản sao đã bỏ query/fragment rồi gắn lại query. Mã lỗi: `blocked_url`, `timeout`, `http_error` (+ `httpStatus`), `too_large`, `invalid_feed`, `network`. Lưu công việc trả `{ ok: false, invalidFeeds }` thay vì ném, để form chỉ đúng feed sai — `safeDetail` của `NexaError` không tới renderer.

### D5. Tóm tắt: một lời gọi `complete`, không tool
`startup-task-summary.ts` theo khuôn `briefing-summary.ts`: system prompt cố định (tiếng Việt, chỉ dùng bài đã liệt kê, nhóm theo chủ đề, ghi nguồn), sau đó hướng dẫn người dùng trong khối "cấu hình người dùng", rồi danh sách bài trong khối dữ liệu có rào rõ ràng (mô tả bỏ HTML, cắt 300 ký tự). Dùng model mặc định của profile và timeout cấu hình sẵn. Cho phép markdown (thẻ render bằng `MarkdownText`). Trần đầu ra 2000 ký tự (cắt kèm `…`). Không có bài thì không gọi model. Nội dung feed không tự đóng được khối dữ liệu (thẻ rào bị gỡ khỏi dữ liệu).

Khác đoạn dẫn của bản tin, ở đây **không** chặn provider ngoài tổ chức: dữ liệu là tin công khai và hướng dẫn do người dùng tự viết cho đúng công việc này.

### D6. Lưu trữ: migration 17
```
startup_tasks(id, profile_id → profiles ON DELETE CASCADE, enabled, payload_ciphertext, created_at, updated_at)
startup_task_runs(task_id PRIMARY KEY → startup_tasks ON DELETE CASCADE, status, data_date, finished_at, payload_ciphertext)
```
`payload_ciphertext` của task: tên, hướng dẫn, URL. Của run: tóm tắt, danh sách bài, lỗi từng feed, số bài bị cắt. Một hàng run mỗi task (UPSERT) — đúng yêu cầu "không giữ lịch sử", không cần retention job.

### D7. Hỏi tiếp = hội thoại mới có tin nhắn mở đầu
`startupTasks:followUp(taskId)` ở main dựng nội dung từ run đã lưu (không lấy từ renderer), gọi `ConversationRepository.create` + `appendMessage` vai `assistant`, trả id hội thoại để renderer điều hướng. Hội thoại độc lập với công việc nên xoá công việc không xoá hội thoại.

### D8. Giao diện
- Cài đặt → nhóm Ứng dụng → "Công việc tự động": luôn hiện công tắc bật tính năng (để người dùng tìm được nó); danh sách và form chỉ hiện khi cờ bật. Editor theo `list-first-editors`, nút "Chạy thử" gọi `runNow`.
- Hôm nay: `StartupTaskCards` sau bản tin, mỗi công việc đang bật một thẻ; trạng thái hiển thị `running | never | failed | empty | ready` suy ra từ `StartupTaskView` (`running` là cờ riêng, `status` của run chỉ là `ok | partial | failed`).

## Risks / Trade-offs

- [Feed là nội dung không tin cậy, có thể chứa prompt injection] → model không có tool, nội dung nằm trong khối dữ liệu, danh sách bài hiển thị do code chọn; tệ nhất là đoạn tóm tắt sai lệch.
- [Feed URL lộ sở thích người dùng ra mạng/proxy công ty] → tính năng opt-in sau cờ, IT chặn được bằng `allowedDomains`/`forcedFeatures`; không log URL đầy đủ (chỉ host).
- [Gửi nội dung bài và hướng dẫn tới provider LLM ngoài] → dữ liệu là tin công khai, hướng dẫn do người dùng tự viết; chính sách `allowDirectOpenAi` của tổ chức vẫn quyết định model mặc định có được là provider ngoài hay không.
- [Nhiều feed không có `pubDate` hoặc giờ sai múi] → bỏ bài không có ngày; dùng `published`/`updated` (Atom) và `pubDate`/`dc:date` (RSS), parse theo offset có trong chuỗi.
- [Mở app nhiều máy/profile] → `isDue` theo profile; chấp nhận mỗi profile chạy riêng.
- [App mở qua đêm không có tin mới] → có chủ ý (yêu cầu "khi mở app"); thẻ ghi ngày dữ liệu và có "Chạy lại".

## Migration Plan

Migration 17 chỉ thêm bảng; rollback = `down` xoá hai bảng. Cờ mặc định tắt nên bản phát hành không đổi hành vi cho tới khi người dùng/IT bật.

## Open Questions

- Có nên gợi ý sẵn vài feed AI phổ biến khi tạo công việc không? Đề xuất: chưa làm (YAGNI), người dùng tự dán URL.
