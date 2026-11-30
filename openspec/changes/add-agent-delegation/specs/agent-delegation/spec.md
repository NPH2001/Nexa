## ADDED Requirements

### Requirement: Người dùng liên kết agent với các agent được giao việc
Hệ thống SHALL cho phép người dùng chọn, cho mỗi agent, danh sách agent mà nó được giao việc. Mọi agent trong danh sách SHALL thuộc cùng profile và khác chính agent đó. Xoá một agent SHALL xoá mọi liên kết tới và từ nó.

#### Scenario: Lưu danh sách liên kết
- **WHEN** người dùng chọn agent B và C làm agent được giao việc của A rồi bấm lưu
- **THEN** A có `delegateIds` gồm B và C

#### Scenario: Không tự liên kết
- **WHEN** danh sách liên kết của A chứa chính A
- **THEN** hệ thống từ chối bằng lỗi validation và không lưu gì

#### Scenario: Không liên kết agent của profile khác
- **WHEN** danh sách liên kết chứa id agent không thuộc profile hiện tại
- **THEN** hệ thống từ chối bằng lỗi validation và không lưu gì

#### Scenario: Xoá agent được liên kết
- **WHEN** người dùng xoá agent B đang nằm trong danh sách liên kết của A
- **THEN** `delegateIds` của A không còn B

### Requirement: Tool giao việc chỉ xuất hiện khi agent có liên kết
Hệ thống SHALL chỉ đưa tool `nexa_giao_viec_agent` vào khối `tools` khi hội thoại gắn một agent có ít nhất một agent liên kết `active`. Tên, mô tả và JSON schema của tool SHALL là hằng số. Danh sách agent liên kết SHALL nằm trong khối hướng dẫn agent của system prompt.

#### Scenario: Agent không có liên kết
- **WHEN** hội thoại gắn agent không có agent liên kết nào
- **THEN** khối `tools` không chứa `nexa_giao_viec_agent`

#### Scenario: Agent liên kết đã archive
- **WHEN** mọi agent liên kết của A đều đã archive
- **THEN** khối `tools` không chứa `nexa_giao_viec_agent`

#### Scenario: Agent có liên kết
- **WHEN** hội thoại gắn agent A có agent liên kết B đang active
- **THEN** khối `tools` chứa `nexa_giao_viec_agent` và system message liệt kê id cùng tên của B

### Requirement: Lượt con không có quyền rộng hơn agent nào
Hệ thống SHALL chạy agent được giao việc với trần tool là phần giao chỉ đọc giữa trần của agent cha và trần của agent con. Lượt con SHALL NOT thấy hay chạy được tool ghi, SHALL NOT có tool cục bộ, và SHALL NOT giao việc tiếp. Khi hai trần không có phần giao, hệ thống SHALL từ chối giao việc.

#### Scenario: Trần cha rộng, trần con hẹp
- **WHEN** agent cha có trần `all` và agent con có trần `jira-full`
- **THEN** lượt con chạy với trần `jira-read`

#### Scenario: Trần con rộng hơn trần cha
- **WHEN** agent cha có trần `redmine-read` và agent con có trần `all`
- **THEN** lượt con chạy với trần `redmine-read`

#### Scenario: Hai trần khác hệ
- **WHEN** agent cha có trần `jira-read` và agent con có trần `redmine-read`
- **THEN** tool trả lỗi cho model và lượt con không chạy

#### Scenario: Agent con thử gọi tool ghi
- **WHEN** model của lượt con gọi một tool ghi
- **THEN** lời gọi bị từ chối và không có yêu cầu xác nhận nào hiện cho người dùng

#### Scenario: Không giao việc lồng nhau
- **WHEN** lượt con chạy
- **THEN** khối `tools` của nó không chứa `nexa_giao_viec_agent`

### Requirement: Lượt con dùng cùng model và chỉ nhận mô tả việc
Hệ thống SHALL chạy lượt con với đúng model và provider của lượt cha. History của lượt con SHALL chỉ gồm đoạn `task` do agent cha viết; hệ thống SHALL NOT nạp lịch sử hội thoại, memory, cam kết, tri thức BA hay tài liệu đính kèm vào lượt con.

#### Scenario: Model của lượt con
- **WHEN** lượt cha chạy trên model M
- **THEN** lượt con gọi đúng model M

#### Scenario: Context của lượt con
- **WHEN** lượt cha có memory và tài liệu đính kèm
- **THEN** request của lượt con chỉ có system prompt, hướng dẫn agent con và `task`

### Requirement: Kết quả giao việc quay về agent cha như dữ liệu
Hệ thống SHALL trả câu trả lời cuối của lượt con cho agent cha dưới dạng tool result đã rào. Kết quả dài hơn 8000 ký tự SHALL bị cắt và đánh dấu chưa đầy đủ. Lời gọi tool của lượt con SHALL được ghi vào message assistant của lượt cha và áp cùng nhãn phạm vi dữ liệu của hội thoại.

#### Scenario: Giao việc thành công
- **WHEN** agent con trả lời "Có 3 issue quá hạn"
- **THEN** agent cha nhận tool result chứa nội dung đó trong khối dữ liệu đã rào

#### Scenario: Agent con đọc hệ thống chỉ-nội-bộ
- **WHEN** lượt con gọi một tool đọc Outlook
- **THEN** hội thoại được gắn nhãn `internal_only` như khi agent cha tự gọi

#### Scenario: Huỷ giữa chừng
- **WHEN** người dùng bấm Huỷ trong lúc lượt con chạy
- **THEN** cả lượt con và lượt cha dừng

### Requirement: Giới hạn số lần giao việc
Hệ thống SHALL cho phép tối đa 3 lần giao việc trong một lượt cha. Lần thứ tư SHALL bị từ chối bằng tool result lỗi, không fatal.

#### Scenario: Vượt hạn mức
- **WHEN** model gọi `nexa_giao_viec_agent` lần thứ tư trong cùng lượt
- **THEN** tool trả lỗi và không lượt con nào được chạy thêm

### Requirement: Không giao việc trong kênh ChatGPT
Hệ thống SHALL NOT cung cấp giao việc cho lượt chat chạy qua provider `chatgpt`.

#### Scenario: Hội thoại dùng ChatGPT
- **WHEN** hội thoại gắn agent có liên kết và chạy trên model `chatgpt`
- **THEN** không có lượt con nào được chạy và hướng dẫn gửi đi không liệt kê agent liên kết
