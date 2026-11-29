# transaction-flow-playback Specification

## Purpose
TBD - created by archiving change add-system-landscape-simulator. Update Purpose after archive.
## Requirements
### Requirement: Định nghĩa luồng giao dịch

Người dùng SHALL tạo, sửa, đổi tên, xoá luồng giao dịch trong sơ đồ kiến trúc. Luồng SHALL có tên
(bắt buộc, ≤ 80 ký tự, không trùng trong sơ đồ), mô tả tuỳ chọn, và tối đa 40 bước có thứ tự.
Luồng chưa có bước nào SHALL lưu được nhưng SHALL NOT phát lại được. Mỗi bước
SHALL tham chiếu một cạnh có sẵn, một chiều `request` (nguồn → đích) hoặc `response` (đích →
nguồn), và một mô tả message/API (bắt buộc, ≤ 500 ký tự). Người dùng SHALL đổi thứ tự bước.

#### Scenario: Thêm bước

- **WHEN** người dùng thêm bước dùng cạnh "Mobile Banking → API Gateway", chiều `request`, message
  "POST /transfers"
- **THEN** bước xuất hiện cuối danh sách bước của luồng với số thứ tự kế tiếp

#### Scenario: Chiều trả lời

- **WHEN** một bước dùng cạnh "ESB → Core T24" với chiều `response`
- **THEN** khi phát lại, mũi tên của bước đó được vẽ từ Core T24 về ESB

### Requirement: Cảnh báo luồng bị đứt

Hệ thống SHALL cảnh báo (không chặn lưu) khi điểm đến của một bước khác điểm xuất phát của bước kế
tiếp, vì luồng thật có thể có bước bất đồng bộ.

#### Scenario: Hai bước không nối nhau

- **WHEN** bước 2 kết thúc ở "Core T24" và bước 3 bắt đầu ở "Napas"
- **THEN** bước 3 hiện cảnh báo "Không bắt đầu từ nơi bước 2 kết thúc" và luồng vẫn lưu được

### Requirement: Phát lại luồng có tô sáng

Khi người dùng chọn một luồng, sơ đồ SHALL vào chế độ phát lại ở bước 1. Bước hiện tại SHALL tô sáng
cạnh và hai node của bước đó; node và cạnh không thuộc luồng SHALL mờ đi. Khung phát lại SHALL hiện
"Bước i / n", nguồn → đích theo chiều của bước, giao thức của cạnh và message. Người dùng SHALL đi
bước trước/sau bằng nút và phím mũi tên trái/phải, nhảy tới bước bất kỳ bằng cách chọn trong danh
sách bước, và thoát chế độ phát lại bằng Esc.

#### Scenario: Sang bước sau

- **WHEN** đang ở bước 1/5 và người dùng nhấn mũi tên phải
- **THEN** bước 2 được tô sáng, khung hiện "Bước 2 / 5" kèm message của bước 2

#### Scenario: Bước cuối

- **WHEN** đang ở bước 5/5
- **THEN** nút "Bước sau" bị vô hiệu và nhấn mũi tên phải không đổi bước

#### Scenario: Thoát

- **WHEN** người dùng nhấn Esc trong chế độ phát lại
- **THEN** sơ đồ trở lại bình thường, không node nào bị làm mờ

### Requirement: Tự chạy

Khung phát lại SHALL có nút "Chạy" tự chuyển bước mỗi 2 giây và dừng ở bước cuối; nút đổi thành
"Tạm dừng" khi đang chạy. Bất kỳ thao tác chuyển bước thủ công nào SHALL dừng tự chạy. Khi người dùng
bật `prefers-reduced-motion`, chuyển bước SHALL không có hiệu ứng động.

#### Scenario: Chạy hết luồng

- **WHEN** người dùng bấm "Chạy" ở bước 1/3
- **THEN** sau khoảng 4 giây sơ đồ ở bước 3/3, tự chạy dừng và nút trở lại "Chạy"

#### Scenario: Can thiệp thủ công

- **WHEN** đang tự chạy và người dùng nhấn mũi tên trái
- **THEN** tự chạy dừng và sơ đồ lùi một bước

### Requirement: Trạng thái tô sáng là hàm thuần

Trạng thái tô sáng của một bước (cạnh hiện tại, node nguồn/đích theo chiều, tập node/cạnh thuộc
luồng) SHALL được tính bằng một hàm thuần trên sơ đồ, luồng và chỉ số bước, để test được không cần
renderer.

#### Scenario: Cùng đầu vào

- **WHEN** hàm được gọi hai lần với cùng sơ đồ, luồng và chỉ số bước
- **THEN** hai kết quả bằng nhau

