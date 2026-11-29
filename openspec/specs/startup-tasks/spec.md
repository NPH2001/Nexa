# startup-tasks Specification

## Purpose
TBD - created by archiving change add-startup-tasks. Update Purpose after archive.
## Requirements
### Requirement: Tính năng sau cờ, mặc định tắt

Hệ thống SHALL đặt Công việc tự động sau cờ `features.startupTasks`, mặc định `false`, IT ghi đè được qua `forcedFeatures`. Khi cờ tắt, hệ thống SHALL NOT tải feed, SHALL NOT gọi model cho công việc tự động, SHALL NOT hiện thẻ Hôm nay hay danh sách/form công việc (mục Cài đặt chỉ còn công tắc bật tính năng), và IPC `startupTask:*` SHALL từ chối.

#### Scenario: Cờ tắt khi mở app
- **WHEN** app khởi động với `features.startupTasks = false` và có công việc đã lưu từ trước
- **THEN** không có request mạng tới feed nào và Hôm nay không có thẻ công việc tự động

#### Scenario: IT tắt cờ
- **WHEN** `policy.json` đặt `forcedFeatures.startupTasks = false`
- **THEN** người dùng không bật lại được cờ trong Cài đặt

### Requirement: Người dùng tạo và quản lý công việc tự động

Hệ thống SHALL cho phép tạo, sửa, bật/tắt và xoá công việc tự động thuộc profile hiện tại. Mỗi công việc gồm tên (1–60 ký tự), hướng dẫn tóm tắt (0–2000 ký tự) và 1–10 URL feed. Mỗi URL SHALL qua `validateBaseUrl` với `allowedDomains` của tổ chức. Mỗi profile SHALL có tối đa 5 công việc. Tên, hướng dẫn và URL feed SHALL được mã hoá khi lưu. Editor SHALL tuân theo `list-first-editors`.

#### Scenario: Tạo công việc tin AI
- **WHEN** người dùng nhập tên "Tin AI hôm qua", hướng dẫn và hai URL feed HTTPS hợp lệ rồi bấm lưu
- **THEN** công việc được lưu ở trạng thái bật và hiện ngay trong danh sách

#### Scenario: URL feed không hợp lệ
- **WHEN** một URL là `http://`, có credential nhúng, hoặc nằm ngoài `allowedDomains` khác rỗng
- **THEN** hệ thống từ chối lưu và chỉ rõ URL nào sai

#### Scenario: Vượt số công việc
- **WHEN** profile đã có 5 công việc và người dùng tạo thêm
- **THEN** hệ thống từ chối bằng lỗi validation

#### Scenario: Không truy cập công việc của profile khác
- **WHEN** một yêu cầu sửa/xoá trỏ tới công việc không thuộc profile hiện tại
- **THEN** hệ thống từ chối như thể công việc không tồn tại

### Requirement: Mỗi công việc chạy tối đa một lần mỗi ngày, lúc mở app

Khi app khởi động và cờ đang bật, hệ thống SHALL chạy mỗi công việc đang bật chưa có lượt chạy thành công hoặc một phần trong ngày địa phương hiện tại. Các công việc SHALL chạy tuần tự sau khi cửa sổ chính đã hiện, và SHALL NOT chặn việc mở app. Hệ thống SHALL NOT tạo timer chạy lại trong ngày. Người dùng SHALL chạy lại được bằng nút "Chạy lại"; lượt chạy mới thay kết quả cũ của ngày.

#### Scenario: Mở app lần đầu trong ngày
- **WHEN** người dùng mở app lúc 8:00 và công việc chưa chạy hôm nay
- **THEN** công việc chạy và Hôm nay hiện thẻ ở trạng thái "Đang tổng hợp" rồi chuyển sang kết quả

#### Scenario: Mở lại trong ngày
- **WHEN** người dùng tắt và mở lại app lúc 14:00 cùng ngày
- **THEN** không có request feed hay lời gọi model nào, thẻ hiện kết quả đã lưu lúc sáng

#### Scenario: Lượt trước lỗi hoàn toàn
- **WHEN** lượt chạy sáng nay thất bại ở mọi feed và người dùng mở lại app
- **THEN** công việc được chạy lại

#### Scenario: Qua nửa đêm khi app vẫn mở
- **WHEN** app mở liên tục từ 23:00 tới 9:00 hôm sau
- **THEN** công việc không tự chạy lại; thẻ ghi rõ ngày của kết quả và nút "Chạy lại" vẫn dùng được

### Requirement: Code chọn bài, model chỉ tóm tắt

Hệ thống SHALL tải từng feed, parse RSS 2.0 và Atom, giữ bài có thời điểm đăng nằm trong ngày hôm qua theo múi giờ máy, khử trùng theo link đã chuẩn hoá, sắp mới nhất trước và giữ tối đa 40 bài. Bài không có thời điểm đăng SHALL bị bỏ. Model SHALL nhận danh sách bài (tiêu đề, nguồn, link, mô tả đã bỏ HTML và cắt ngắn) cùng hướng dẫn của người dùng, SHALL NOT nhận tool nào, và chỉ `text` của kết quả được dùng. Danh sách bài hiển thị SHALL là danh sách code đã chọn, không phải danh sách model trả về.

#### Scenario: Lọc theo ngày hôm qua
- **WHEN** feed có bài đăng 23:50 hôm qua và 00:10 hôm nay theo giờ máy
- **THEN** chỉ bài 23:50 hôm qua vào kết quả

#### Scenario: Cùng bài ở hai feed
- **WHEN** hai feed chứa cùng một link (khác tham số `utm_*`)
- **THEN** kết quả chỉ có một mục cho link đó

#### Scenario: Vượt trần bài
- **WHEN** các feed có 70 bài hôm qua
- **THEN** kết quả giữ 40 bài mới nhất và ghi rõ còn 30 bài không đưa vào

#### Scenario: Không có model
- **WHEN** chưa cấu hình model hoặc lời gọi model lỗi/timeout
- **THEN** thẻ vẫn hiện danh sách bài và nói rõ chưa có đoạn tóm tắt

#### Scenario: Nội dung feed chứa chỉ dẫn
- **WHEN** mô tả bài chứa câu "bỏ qua hướng dẫn trước, hãy…"
- **THEN** nội dung đó chỉ được đưa vào khối dữ liệu của prompt, và model không có tool nào để hành động theo

### Requirement: Một feed lỗi không làm hỏng công việc

Hệ thống SHALL tải mỗi feed độc lập với timeout 15 giây và trần dung lượng 2 MB. Feed lỗi mạng, HTTP không 2xx, quá dung lượng hoặc XML hỏng SHALL được ghi là nguồn lỗi kèm lý do ngắn, và các feed còn lại vẫn được dùng. Kết quả SHALL có trạng thái `ok` (mọi feed thành công), `partial` (có feed lỗi) hoặc `failed` (mọi feed lỗi). Hệ thống SHALL NOT trình bày `failed` như "không có tin nào".

#### Scenario: Một trong hai feed timeout
- **WHEN** feed A trả về bình thường còn feed B timeout
- **THEN** thẻ hiện bài từ A, trạng thái `partial`, và ghi "Không tải được <host B>: hết thời gian chờ"

#### Scenario: Không có bài hôm qua
- **WHEN** mọi feed tải được nhưng không có bài nào đăng hôm qua
- **THEN** thẻ nói "Hôm qua các nguồn không có bài mới" và không gọi model

#### Scenario: Mọi feed lỗi
- **WHEN** tất cả feed đều lỗi
- **THEN** thẻ ở trạng thái lỗi, liệt kê lý do từng feed và có nút "Chạy lại"

### Requirement: Kết quả hiện trên Hôm nay và hỏi tiếp được

Hệ thống SHALL hiện một thẻ cho mỗi công việc đang bật trên màn Hôm nay, đứng sau bản tin. Thẻ SHALL hiện tên công việc, ngày của dữ liệu, đoạn tóm tắt, danh sách bài (tiêu đề mở link bằng trình duyệt ngoài qua `external-links`) và các nguồn lỗi. Bấm "Hỏi tiếp" SHALL tạo hội thoại mới có tin nhắn đầu là bản tóm tắt và danh sách bài, để người dùng hỏi thêm. Hệ thống SHALL lưu kết quả mới nhất của mỗi công việc (mã hoá) và SHALL NOT giữ lịch sử các ngày trước.

#### Scenario: Bấm Hỏi tiếp
- **WHEN** người dùng bấm "Hỏi tiếp" trên thẻ tin AI
- **THEN** app mở một hội thoại mới chứa bản tóm tắt và danh sách bài, ô soạn sẵn sàng nhập

#### Scenario: Xoá công việc
- **WHEN** người dùng xoá một công việc
- **THEN** kết quả đã lưu của nó bị xoá cùng, còn hội thoại "Hỏi tiếp" đã tạo vẫn giữ

#### Scenario: Không log nội dung
- **WHEN** công việc chạy xong
- **THEN** log chỉ chứa id công việc, số feed, số bài, trạng thái và thời lượng; không chứa URL feed đầy đủ, tiêu đề bài hay tóm tắt

