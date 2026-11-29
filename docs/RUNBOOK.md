# Runbook — điều tra sự cố Nexa

Dành cho đội hỗ trợ và vận hành.

Đây là hiện thực của yêu cầu §15.2 và của tiêu chí nghiệm thu §21:
_"Có request_id/operation_id cục bộ; có thể đối chiếu với usage log LiteLLM và lịch sử Atlassian."_

---

## Nguyên tắc: ba nguồn, hai mã

Nexa **không** có kho log tập trung (§4.1). Mọi cuộc điều tra là ghép ba nguồn lại:

| Nguồn                              | Chứa gì                                                          | Ai truy cập        |
| ---------------------------------- | ---------------------------------------------------------------- | ------------------ |
| Log cục bộ trên máy người dùng     | request_id, operation_id, error_code, thời gian, trạng thái tool | Người dùng tự xuất |
| Usage log của LiteLLM              | model, token, latency, trạng thái, key alias                     | Quản trị LiteLLM   |
| Activity/audit của Jira/Confluence | ai làm gì, lên đối tượng nào, lúc nào                            | Quản trị Atlassian |

Hai mã nối chúng lại:

- **`request_id`** (`req_<32 hex>`) — một lượt hỏi–đáp. Có ở mọi log dòng liên quan và trong
  header `X-Request-ID` gửi tới LiteLLM.
- **`operation_id`** (UUID) — một thao tác thay đổi dữ liệu. Sinh lúc mở màn hình xác nhận,
  theo suốt tới khi có kết quả.

**Không có mã nào trong ba nguồn chứa nội dung hội thoại, nội dung file, API key hay PAT.**

---

## Bước 1 — Lấy gói chẩn đoán từ người dùng

Hướng dẫn người dùng: **Cài đặt → Chẩn đoán → Xuất gói chẩn đoán**.

Gói được mở sẵn trong thư mục Downloads, gồm:

| File               | Nội dung                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `summary.json`     | Phiên bản, nền tảng, driver SQLite, backend kho bảo mật, trạng thái kết nối (chỉ hostname), danh sách model, cấu hình đã lược |
| `correlation.json` | 200 sự kiện gần nhất: event_type, request_id, operation_id, status, error_code                                                |
| `nexa*.log`        | Log ứng dụng đã redact                                                                                                        |

Gói này an toàn để gửi qua email nội bộ. Nếu bạn thấy trong đó một chuỗi trông giống secret,
**đó là lỗi** — báo ngay, kèm mẫu, để bổ sung vào `Redactor`.

## Bước 2 — Tìm mã yêu cầu

Người dùng thường đã có sẵn: mọi thông báo lỗi trong Nexa đều hiển thị `Mã yêu cầu: req_…`.

Nếu không, tìm trong `correlation.json` theo thời điểm xảy ra sự cố.

```bash
# Toàn bộ dòng log của một lượt
grep 'req_01H2X3…' nexa.log | python3 -m json.tool

# Chỉ các sự kiện bảo mật
grep '"category":"security"' nexa.log
```

## Bước 3 — Đối chiếu

### Chat lỗi hoặc chậm

1. **Local**: tìm `llm-request-completed` cùng `request_id` → có `durationMs`, `model`, `finishReason`.
2. **LiteLLM**: tra usage log theo cùng `request_id` (đi trong header `X-Request-ID`).
   - Có bản ghi ⇒ request đã tới gateway. So `durationMs` hai bên để biết độ trễ nằm ở mạng hay ở model.
   - Không có bản ghi ⇒ request chưa rời máy: xem `llm-http-error` hoặc lỗi mạng trong local log.

### Thao tác Jira/Confluence

1. **Local**: tìm `operation_id` trong `correlation.json`. Chuỗi sự kiện mong đợi:
   `tool.approved` → `tool.executed` (hoặc `tool.uncertain`).
2. **Atlassian**: mở activity/audit của tài khoản người dùng, lọc theo khoảng thời gian của
   `operation_id` đó.
   - Có thao tác ⇒ đã thực hiện, dù local báo `uncertain`.
   - Không có ⇒ chưa thực hiện, cho phép thử lại an toàn.

Nexa **không** gửi `operation_id` sang Atlassian (API Atlassian không có chỗ nhận), nên việc
đối chiếu ở đây dựa vào **tài khoản + thời gian + đối tượng**, không phải khớp mã trực tiếp.
Đây là giới hạn đã biết của §11.2: _"MVP không cam kết audit tập trung end-to-end."_

---

## Sự cố thường gặp

### App không mở được

Log ghi `app-startup-failed` kèm `errorCode` **trước** khi hiện dialog.

| errorCode            | Nguyên nhân                              | Xử lý                                                                                                    |
| -------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `SECRET_UNAVAILABLE` | Kho bảo mật không giải mã được           | Người dùng có đang đăng nhập đúng tài khoản Windows cũ không? Dữ liệu có bị copy từ máy khác không?      |
| `LOCAL_DB_LOCKED`    | DB bị giữ, hỏng, hoặc schema mới hơn app | Đóng hết tiến trình Nexa. Nếu là "schema newer than app", người dùng đã cài đè bản cũ — cài lại bản mới. |

Không có file log nào ⇒ ổ đĩa không ghi được. App vẫn chạy nhưng chỉ log trong RAM; gói chẩn
đoán khi đó chứa `memory-log.jsonl`.

### "Không xác định được thao tác đã hoàn tất hay chưa"

Đây là hành vi **đúng thiết kế** (§16), không phải lỗi.

1. Trong Nexa, banner vàng ở đầu màn hình liệt kê các thao tác treo → bấm **Kiểm tra kết quả**.
   Nexa tự tra tại hệ thống đích.
2. Nếu Nexa báo _"Không tra cứu được"_, phải kiểm tra thủ công tại Jira/Confluence **trước khi**
   cho người dùng thử lại. Thử lại mù là cách chắc chắn tạo dữ liệu trùng.

### Không kết nối được Jira/Confluence

Thứ tự kiểm tra:

1. `mcp:status` trong Cài đặt — trạng thái `error` kèm mã lỗi.
2. `MCP_SERVER_UNAVAILABLE` ⇒ tiến trình MCP không khởi động được. Kiểm tra lệnh MCP đã cài trên
   máy chưa (xem `NEXA_MCP_COMMAND`).
3. `ATLASSIAN_AUTH_FAILED` ⇒ PAT hết hạn, bị thu hồi, hoặc tài khoản thiếu quyền với dự án/space
   cụ thể. Nexa không phân biệt được ba trường hợp này — Atlassian trả cùng một mã.
4. `DOMAIN_NOT_ALLOWED` ⇒ URL không nằm trong allowlist của `policy.json`.

**Lưu ý:** bấm "Kiểm tra kết nối" sẽ **khởi động lại tiến trình MCP** và làm hỏng tool đang chạy
dở (OPEN-QUESTIONS E4).

### Không kết nối được Microsoft 365 (Outlook/Teams)

Mục Microsoft 365 trong Cài đặt nói trạng thái; không có ô nhập nào để sai.

1. "Cần IT cấu hình" ⇒ `policy.json` thiếu `microsoft365.clientId`/`tenantId` (GUID), hoặc
   `allowedDomains` không rỗng mà thiếu `graph.microsoft.com`/`login.microsoftonline.com` (log
   `m365-hosts-not-allowed`). Mẫu:
   `"microsoft365": { "clientId": "<GUID>", "tenantId": "<GUID>" }`.
2. "Chỉ hỗ trợ Windows" ⇒ đúng thiết kế; hoặc broker không nạp được trên Windows (log
   `m365-broker-load-failed`) — kiểm `resources/app.asar.unpacked` có `msal-node-runtime.node` và
   `msalruntime.dll`.
3. `M365_CONSENT_REQUIRED` (AADSTS65001) ⇒ tổ chức bắt admin consent; IT cấp consent cho các scope
   trong OPEN-QUESTIONS N4.
4. `M365_POLICY_BLOCKED` (AADSTS53xxx) ⇒ Conditional Access chặn máy/ứng dụng; IT xem log đăng nhập
   Entra của người dùng.
5. Trạng thái "Phiên đã hết hạn" ⇒ làm mới im lặng thất bại; người dùng bấm "Kết nối" lại. Nexa không
   bao giờ tự bật hộp thoại đăng nhập ở nền.

Ngắt kết nối chỉ gỡ tài khoản khỏi Nexa, không đăng xuất Windows hay Office.

### Không kết nối được ServiceDesk Plus

1. `SDP_AUTH_FAILED` ⇒ PAT (technician authtoken) sai, hết hạn hoặc bị thu hồi.
2. `SDP_ACCOUNT_NOT_FOUND` ⇒ PAT đúng nhưng không có technician nào có login name/email trùng tên
   tài khoản đã nhập.
3. `UPSTREAM_UNAVAILABLE` "redirect refused" ⇒ URL đang trỏ vào trang chuyển hướng (thường là
   http→https hoặc thiếu đường dẫn gốc); nhập đúng URL gốc https của SDP.
4. Lỗi chứng chỉ ⇒ CA nội bộ chưa có trong kho chứng chỉ Windows (Nexa dùng kho đó qua `net.fetch`).

Nội dung mail, chat và ticket không bao giờ được gửi tới provider ngoài: nếu người dùng chat bằng
model OpenAI, trợ lý sẽ nói không có công cụ Outlook/Teams/SDP — đó là đúng thiết kế (ADR 0012).

### Người dùng nói "AI quên mất đoạn trước"

Tìm `truncatedContextCount > 0` trên message. Hội thoại đã vượt cửa sổ ngữ cảnh và các message
cũ bị lược bỏ (ADR 0006 — cửa sổ trượt, không tóm tắt).

Cách xử lý: bắt đầu hội thoại mới, đổi sang model có cửa sổ lớn hơn trong Cài đặt → Model, hoặc
với thông tin ổn định cần dùng lâu dài, yêu cầu người dùng thêm một mục tại **Cài đặt → Nexa nhớ**.
Không khuyên lưu bí mật, credential hoặc nội dung chỉ có ý nghĩa nhất thời thành memory.

### Memory không được áp dụng như mong đợi

Kiểm tra tại **Cài đặt → Nexa nhớ** theo thứ tự:

1. Mục phải ở trạng thái active và chưa hết hạn.
2. Memory theo hội thoại chỉ áp dụng cho đúng hội thoại đã chọn. Nếu hội thoại nguồn bị xoá,
   anchor bị gỡ và mục đó không còn được đưa vào context cho đến khi người dùng sửa lại.
3. Khi dùng model/provider ngoài tổ chức, chỉ mục có nhãn **Cho phép provider ngoài** được gửi.
   Đây là hành vi fail-closed; không đổi nhãn để "thử cho chạy" nếu nội dung nhạy cảm.
4. Context chỉ nhận tối đa 50 mục mới nhất và tối đa 10% token budget. Khi gần 50 mục, UI sẽ cảnh
   báo để người dùng gộp hoặc archive các mục cũ.

Log `memory-context` chỉ có provider và số lượng eligible/included/truncated; tuyệt đối không có
nội dung memory. Nếu log có plaintext memory thì coi là sự cố dữ liệu và báo ngay.

### Người dùng nói "trợ lý bảo là không có công cụ phù hợp"

Đây là chế độ lỗi đã lường trước của ADR 0009 (thu hẹp danh mục tool) và là chế độ lỗi **âm
thầm** — nó không sinh error code nào, nên chỉ phát hiện được qua lời người dùng.

Grep sự kiện `tool-preset` trong log. Mỗi lượt có ít nhất một dòng:

```
tool-preset  preset=jira-read  toolCount=34  expanded=false
tool-preset  preset=all        toolCount=98  expanded=true    ← có dòng này = model đã tự mở rộng
```

Đọc như sau:

| Thấy gì                             | Nghĩa là                                                                          | Làm gì                                                                                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `expanded=true` rồi vẫn lỗi         | Model đã có đủ 98 tool. Vấn đề **không** phải thu hẹp danh mục.                   | Điều tra như một lỗi tool thường (mục "Không kết nối được Jira/Confluence")                                                     |
| Chỉ có `expanded=false`, preset hẹp | Model **không** gọi `nexa_mo_rong_tool` — đúng rủi ro chính của ADR 0009          | Tắt `toolScoping` cho máy đó (Cài đặt → Tính năng), xác nhận hết lỗi, rồi báo đội phát triển kèm câu hỏi người dùng đã hỏi      |
| `preset=all-read`                   | Câu hỏi không có tín hiệu Jira/Confluence nào nên bộ chọn không đoán được hệ đích | Hướng dẫn người dùng nhắc rõ "Jira" hoặc "Confluence" trong câu hỏi — vừa là cách khắc phục ngay, vừa là dữ liệu tốt để báo lại |

Tắt toàn tổ chức: `forcedFeatures: { "toolScoping": false }` trong `policy.json` rồi phân phối
lại — không cần build lại app.

**Log không ghi câu hỏi của người dùng** (đúng `docs/security/threat-model.md`). Nên khi báo lại,
phải xin người dùng nguyên văn câu hỏi; không lấy được từ gói chẩn đoán.

### Tìm kiếm báo "kết quả chưa đầy đủ"

Đúng thiết kế (ADR 0005). Lịch sử đã lớn hơn ngân sách quét. Hướng dẫn người dùng thu hẹp từ khoá.
Nếu xảy ra thường xuyên ở pilot thì cần xem lại chiến lược tìm kiếm — ghi nhận lại cho đội phát triển.

---

### Cam kết gắn hồ sơ: "không thấy hồ sơ trên Hôm nay" / "cam kết vẫn bị coi là nội bộ"

Liên kết cam kết ↔ hồ sơ (openspec `connect-today-commitments-and-cases`) có ba hành vi dễ bị
báo nhầm là lỗi:

- **Cờ `baWorkbench` tắt** (Cài đặt hoặc chính sách tổ chức): Hôm nay và Mục tiêu không hiện tên
  hồ sơ, main trả `caseId = null` và từ chối mọi thao tác gắn/gỡ. Liên kết **vẫn nằm trong DB**;
  bật lại cờ là thấy lại. Không có gì bị xoá.
- **"Chưa tải được ngữ cảnh hồ sơ"** trên Hôm nay: đọc metadata hồ sơ thất bại (thường là lỗi giải
  mã). Log có `briefing-case-context-unavailable` với `linkedCount`, không có tên hồ sơ. Đây
  KHÔNG phải hồ sơ đã bị xoá — xoá hồ sơ gỡ liên kết ngay trong DB nên mục đó sẽ không có hồ sơ.
- **Nhãn "Chỉ dùng nội bộ" không mất sau khi gỡ liên kết**: cố ý. Tiêu đề/bước tiếp theo viết
  trong ngữ cảnh hồ sơ có thể là thông tin nghiệp vụ. Cam kết đó không đi vào context, kết quả tool
  hay đoạn dẫn gửi tới provider ngoài. MVP không có thao tác hạ nhãn; nếu người dùng cần dùng việc
  đó với provider ngoài, hướng dẫn họ tạo một cam kết mới không chứa thông tin hồ sơ.

Giới hạn MVP cần nói rõ với người dùng: một cam kết thuộc tối đa một hồ sơ; không có owner/người
được giao hay chia sẻ; không tự tạo việc từ phát hiện checklist; hoàn thành hết việc không có nghĩa
là hồ sơ đã duyệt; không liên kết issue Redmine với hồ sơ.

## Việc KHÔNG được làm

- **Không** yêu cầu người dùng gửi file `nexa.db`. Nó chứa toàn bộ hội thoại đã mã hoá; gửi đi
  là chuyển dữ liệu nhạy cảm ra ngoài máy họ mà không giải quyết được gì (bạn không có khoá).
- **Không** yêu cầu người dùng đọc API key hay PAT cho bạn. Nexa cố ý không hiển thị lại — hỏng
  thì nhập giá trị mới, không cần biết giá trị cũ.
- **Không** tự chỉnh `policy.json` trên máy người dùng. Đó là file do IT phân phối; sửa cục bộ
  sẽ bị ghi đè ở lần cập nhật sau và làm lệch cấu hình so với chính sách.
