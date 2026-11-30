## ADDED Requirements

### Requirement: Tự học nằm sau cờ, mặc định tắt
Hệ thống SHALL đặt không gian Tự học sau cờ `features.learningSpace`, mặc định `false`, IT ghi đè được qua `forcedFeatures`. Khi cờ tắt, hệ thống SHALL NOT hiện mục Tự học hay dòng ôn tập trên Hôm nay, SHALL NOT gọi model cho Tự học, và mọi IPC `learning:*` SHALL bị từ chối ở main.

#### Scenario: Cờ tắt
- **WHEN** `features.learningSpace = false`
- **THEN** thanh điều hướng không có mục Tự học và `learning:list` bị từ chối

#### Scenario: IT khoá cờ
- **WHEN** `policy.json` đặt `forcedFeatures.learningSpace = false`
- **THEN** người dùng không bật được cờ trong Cài đặt

### Requirement: Người dùng tạo và quản lý lộ trình học
Hệ thống SHALL cho phép tạo, đổi tên, archive, khôi phục và xoá lộ trình học thuộc profile hiện tại. Mỗi lộ trình gồm tên (1–100 ký tự), mục tiêu (0–1000 ký tự) và 1–5 nguồn. Mỗi profile SHALL có tối đa 20 lộ trình đang hoạt động. Tên, mục tiêu, nguồn, bài học và thẻ SHALL được mã hoá khi lưu. Renderer SHALL NOT chọn profile.

#### Scenario: Không truy cập lộ trình của profile khác
- **WHEN** một yêu cầu trỏ tới lộ trình không thuộc profile hiện tại
- **THEN** hệ thống từ chối như thể lộ trình không tồn tại

#### Scenario: Xoá lộ trình
- **WHEN** người dùng xoá một lộ trình
- **THEN** nguồn, bài học và thẻ ôn của nó bị xoá theo

#### Scenario: Nội dung không ở dạng plaintext
- **WHEN** một lộ trình được lưu
- **THEN** tên, mục tiêu, nội dung nguồn, bài học và thẻ không xuất hiện ở dạng plaintext trong file DB hay log

### Requirement: Bốn loại nguồn học
Hệ thống SHALL nhận bốn loại nguồn: tài liệu người dùng chọn qua `file:pick` hoặc dán văn bản; trang Confluence hoặc XWiki; mục tri thức BA ở trạng thái `confirmed`; và chủ đề không có nguồn. Với trang wiki, main SHALL tự dựng tham số cho đúng một tool đọc từ URL hoặc id người dùng nhập, SHALL từ chối host không khớp kết nối đã cấu hình, và SHALL NOT gọi tool ghi. Nguồn không đọc được SHALL bị từ chối kèm lý do, không được lưu thành nguồn rỗng. Mỗi nguồn SHALL bị cắt ở 60 000 ký tự, và việc cắt SHALL được nói ra.

#### Scenario: Thêm trang Confluence
- **WHEN** người dùng dán URL một trang Confluence thuộc kết nối đã cấu hình
- **THEN** main gọi `confluence_get_page` với `page_id` tách từ URL và lưu text trang làm nguồn

#### Scenario: URL wiki lạ
- **WHEN** URL trỏ tới host không thuộc kết nối Confluence hay XWiki nào
- **THEN** hệ thống từ chối và không có request nào được gửi đi

#### Scenario: Tri thức BA chưa xác nhận
- **WHEN** người dùng chọn một mục tri thức BA ở trạng thái `draft`
- **THEN** hệ thống từ chối mục đó

### Requirement: Phạm vi dữ liệu của lộ trình theo nguồn
Hệ thống SHALL gắn `data_scope = internal_only` cho lộ trình có nguồn wiki hoặc tri thức BA, và SHALL NOT hạ nhãn này về `standard`. Soạn bài cho lộ trình `internal_only` SHALL chỉ dùng model nội bộ. Lộ trình có nguồn tài liệu SHALL qua cổng `assertModelMayReceiveDocuments` với model được chọn. Lộ trình chỉ có chủ đề SHALL được dùng model ngoài tổ chức.

#### Scenario: Lộ trình có nguồn wiki gặp model ngoài
- **WHEN** model mặc định là provider ngoài tổ chức và lộ trình có nguồn Confluence
- **THEN** soạn bài bị từ chối trước khi có request nào tới provider

#### Scenario: Bỏ nguồn nội bộ không hạ nhãn
- **WHEN** người dùng xoá nguồn wiki duy nhất của một lộ trình `internal_only`
- **THEN** lộ trình vẫn là `internal_only`

#### Scenario: Chủ đề không nguồn
- **WHEN** lộ trình chỉ có chủ đề "Kiến trúc event-driven" và model là provider ngoài
- **THEN** soạn bài được phép

### Requirement: Soạn bài trả bản nháp, người dùng quyết định lưu
Hệ thống SHALL soạn bài học và thẻ ôn bằng một lần gọi model với đầu ra JSON được kiểm bằng schema, tối đa 12 bài và 5 thẻ mỗi bài, thử lại tối đa 3 lần khi sai schema. Kết quả SHALL là bản nháp chưa được lưu. Người dùng SHALL sửa hoặc bỏ được từng bài và thẻ trước khi lưu. Mỗi bài SHALL chỉ trích id nguồn có trong request. Bài không trích nguồn nào, hoặc thuộc lộ trình chỉ có chủ đề, SHALL được đánh dấu chưa đối chiếu và hiện nhãn "Model soạn — chưa đối chiếu nguồn".

#### Scenario: Soạn xong chưa lưu gì
- **WHEN** người dùng bấm "Soạn lộ trình" và model trả JSON hợp lệ
- **THEN** UI hiện bản nháp và DB chưa có bài học hay thẻ nào mới

#### Scenario: Model trích nguồn không tồn tại
- **WHEN** một bài có `sourceRefs` chứa id không có trong request
- **THEN** bản nháp bị coi là sai schema và được thử lại

#### Scenario: Bài không có nguồn
- **WHEN** lộ trình chỉ có chủ đề
- **THEN** mọi bài hiện nhãn "Model soạn — chưa đối chiếu nguồn"

#### Scenario: Model lỗi sau 3 lần
- **WHEN** cả 3 lần trả về JSON sai schema
- **THEN** hệ thống báo lỗi và không lưu gì

### Requirement: Ôn tập giãn cách do người dùng tự chấm
Hệ thống SHALL hiện câu hỏi, cho người dùng lật đáp án, rồi nhận một trong bốn mức Quên / Khó / Được / Dễ. Lịch ôn tiếp theo SHALL được tính bằng hàm thuần từ trạng thái thẻ, mức chấm và thời điểm hiện tại theo ngày địa phương. Model SHALL NOT chấm câu trả lời hay quyết định lịch ôn. Người dùng SHALL tạm ngưng hoặc sửa được một thẻ.

#### Scenario: Thẻ mới chấm "Được"
- **WHEN** người dùng chấm "Được" cho một thẻ chưa ôn lần nào
- **THEN** thẻ đến hạn lại sau 1 ngày

#### Scenario: Chấm "Quên"
- **WHEN** người dùng chấm "Quên" cho một thẻ có khoảng ôn 10 ngày
- **THEN** thẻ quay lại trong phiên ôn hiện tại và số lần quên tăng 1

#### Scenario: Cùng lịch sử, cùng lịch ôn
- **WHEN** hai thẻ có cùng trạng thái được chấm cùng mức vào cùng thời điểm
- **THEN** hai thẻ nhận cùng `due_at`

### Requirement: Tiến độ nói bằng số đếm
Hệ thống SHALL hiện cho mỗi lộ trình: số bài đã học trên tổng số, số thẻ đến hạn hôm nay, và số thẻ đã vững (khoảng ôn từ 21 ngày) trên tổng số. Hệ thống SHALL NOT hiện chuỗi ngày liên tiếp, điểm thưởng hay xếp hạng.

#### Scenario: Đánh dấu đã học
- **WHEN** người dùng đánh dấu một bài là đã học
- **THEN** số bài đã học của lộ trình tăng 1

### Requirement: Nhắc ôn trên Hôm nay
Khi cờ bật và có ít nhất một thẻ đến hạn, Hôm nay SHALL hiện một dòng "Ôn tập hôm nay" kèm số thẻ và nút mở phiên ôn. Dòng này SHALL NOT chứa nội dung câu hỏi hay đáp án, và SHALL NOT làm đổi thứ tự các khu đã có trên Hôm nay.

#### Scenario: Không có thẻ đến hạn
- **WHEN** không có thẻ nào đến hạn
- **THEN** Hôm nay không có dòng ôn tập

#### Scenario: Có thẻ đến hạn
- **WHEN** có 7 thẻ đến hạn
- **THEN** Hôm nay hiện "Ôn tập hôm nay: 7 thẻ" và bấm vào thì mở phiên ôn
