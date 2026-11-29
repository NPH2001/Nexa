## ADDED Requirements

### Requirement: Kết nối ServiceDesk Plus on-prem
Hệ thống SHALL cho phép cấu hình kết nối `sdp` gồm URL máy chủ (HTTPS), tên tài khoản (login name
của technician) và PAT. PAT SHALL nằm trong secure storage. Hệ thống SHALL gọi REST API v3 với header
`authtoken`, qua stack mạng dùng kho chứng chỉ của hệ điều hành.

#### Scenario: Kiểm tra kết nối thành công
- **WHEN** người dùng bấm "Kiểm tra kết nối" với URL, tên tài khoản và PAT hợp lệ
- **THEN** hệ thống tra technician theo login name, lưu id technician cho phiên, và hiện tên hiển thị
  của tài khoản đang hành động

#### Scenario: PAT sai
- **WHEN** SDP trả HTTP 401 hoặc `status_code` 4002 (`UNAUTHORISED`)
- **THEN** kết quả là `SDP_AUTH_FAILED`

#### Scenario: Tên tài khoản không tồn tại
- **WHEN** PAT hợp lệ nhưng không tìm thấy technician có login name đã nhập
- **THEN** kết quả là `SDP_ACCOUNT_NOT_FOUND`, không phải `SDP_AUTH_FAILED`

#### Scenario: URL không phải HTTPS
- **WHEN** người dùng nhập URL `http://`
- **THEN** cấu hình bị từ chối khi lưu, theo cùng quy tắc kiểm URL của các kết nối khác

### Requirement: Tool đọc và ghi ticket SDP
`sdp_search_requests`, `sdp_get_request` và `sdp_list_request_notes` SHALL là READ thuộc cờ
`sdpRead`. `sdp_add_request_note` SHALL là WRITE_LOW thuộc cờ `sdpWrite`. `sdp_update_request`
SHALL là WRITE_HIGH thuộc cờ `sdpUpdate`, và chỉ đổi được status, priority và technician. Mọi lời gọi
ghi SHALL qua Confirmation Guard. Danh mục SHALL NOT có tạo, đóng hay xoá ticket, cũng như file đính
kèm.

#### Scenario: Cập nhật ticket hiện diff
- **WHEN** model đề xuất `sdp_update_request` đổi status của ticket 1234
- **THEN** preview hiện status hiện tại và status mới, cùng tài khoản đang hành động, và chỉ thực thi
  sau khi người dùng xác nhận

#### Scenario: Ghi chú mặc định không hiện cho người yêu cầu
- **WHEN** model đề xuất `sdp_add_request_note` mà không nói rõ chế độ hiển thị
- **THEN** payload có `show_to_requester = false`, và preview nói rõ ghi chú chỉ nội bộ

#### Scenario: Trường không được phép trong update
- **WHEN** model gọi `sdp_update_request` kèm một field ngoài status, priority, technician
- **THEN** validate input thất bại, và không request nào tới SDP

### Requirement: PAT SDP không lọt ra ngoài
PAT SHALL NOT xuất hiện trong log, IPC, renderer hay context model. Redactor SHALL che header
`authtoken`.

#### Scenario: Log lỗi SDP
- **WHEN** một lời gọi SDP thất bại và được log
- **THEN** bản ghi không chứa giá trị PAT, kiểm bằng một PAT giả trong test
