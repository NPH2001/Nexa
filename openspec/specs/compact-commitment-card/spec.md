# compact-commitment-card Specification

## Purpose
TBD - created by archiving change list-first-editors. Update Purpose after archive.
## Requirements
### Requirement: Thẻ cam kết chỉ hiện thông tin đã đặt trên một dòng

Thẻ cam kết trên Mục tiêu SHALL gom hạn, thời điểm check-in, hội thoại nguồn, hồ sơ liên kết (khi BA bật) và thời điểm cập nhật thành một dòng thông tin. Dòng này SHALL chỉ chứa những trường có giá trị. Hội thoại nguồn đã bị xoá SHALL vẫn được nói rõ là "Hội thoại nguồn đã bị xoá". Hội thoại nguồn và hồ sơ SHALL vẫn mở được bằng nút trong dòng đó.

#### Scenario: Cam kết chưa đặt hạn và không gắn hội thoại

- **WHEN** một cam kết không có hạn, không có check-in, không gắn hội thoại hay hồ sơ
- **THEN** dòng thông tin chỉ có thời điểm cập nhật, không có "Chưa đặt" hay "Không gắn hội thoại"

#### Scenario: Cam kết đủ thông tin

- **WHEN** một cam kết có hạn, check-in, hội thoại nguồn và hồ sơ, và BA đang bật
- **THEN** dòng thông tin có đủ bốn mục cùng thời điểm cập nhật, theo thứ tự hạn, check-in, nguồn, hồ sơ, cập nhật, và bấm tên hội thoại thì mở hội thoại đó

#### Scenario: Hội thoại nguồn đã bị xoá

- **WHEN** cam kết còn id hội thoại nguồn nhưng hội thoại đó đã bị xoá
- **THEN** dòng thông tin có "Hội thoại nguồn đã bị xoá"

### Requirement: Mục "Đã hoàn thành" thu gọn mặc định

Mục "Đã hoàn thành" trên Mục tiêu SHALL đóng mặc định khi có ít nhất một cam kết, kèm nhãn có số lượng và trạng thái mở/đóng công bố qua `aria-expanded`. Khi người dùng được điều hướng tới một cam kết đã hoàn thành, mục SHALL tự mở và cuộn tới cam kết đó.

#### Scenario: Có hai cam kết đã hoàn thành

- **WHEN** người dùng mở Mục tiêu
- **THEN** có nút "Đã hoàn thành (2)" với `aria-expanded="false"` và danh sách bên trong không hiện

#### Scenario: Mở từ Hôm nay tới cam kết đã hoàn thành

- **WHEN** người dùng được điều hướng tới một cam kết đã hoàn thành
- **THEN** mục "Đã hoàn thành" mở và thẻ đó được làm nổi bật như hiện nay

#### Scenario: Hoàn thành một cam kết

- **WHEN** người dùng bấm "Hoàn thành" trên một cam kết đang theo dõi
- **THEN** số trong nhãn "Đã hoàn thành (n)" tăng lên một, và trạng thái mở/đóng của mục không đổi

