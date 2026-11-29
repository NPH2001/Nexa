# ADR 0012 — Nguồn tool REST trực tiếp và SSO Microsoft 365 qua WAM

**Trạng thái:** Đề xuất
**Ngày:** 2026-11-29

## Bối cảnh

Openspec `connect-microsoft-365-and-sdp` nối Nexa với Outlook, Teams và ServiceDesk Plus on-prem.
Cả ba nói REST, không có MCP server nào được tổ chức duyệt. Người dùng muốn Outlook/Teams dùng tài
khoản đang đăng nhập Windows (không nhập mật khẩu); SDP dùng URL + tên tài khoản technician + PAT.

## Quyết định

1. **`DirectToolSource`** (`@nexa/work-mcp-servers`) là implementation thứ ba của `McpToolSource`:
   registry `ToolDefinition[]` viết tay + một executor `(definition, args) → string`. Router,
   `AgentRuntime`, ConfirmationGuard (ADR 0007) và preset (ADR 0009) không đổi. "Server công bố"
   được thay bằng "kết nối đã xác thực".
2. **Microsoft 365 = MSAL Node + `NativeBrokerPlugin` (WAM).** `clientId`/`tenantId` lấy từ
   `policy.json`. Kết nối thử `prompt: 'none'` (SignInSilently bằng tài khoản Windows) rồi mới mở hộp
   thoại của Windows, và chỉ khi người dùng bấm "Kết nối". Làm mới nền không bao giờ mở hộp thoại.
   Access token chỉ nằm trong main process. Cache MSAL lưu qua secure storage. Ngoài Windows:
   `unsupported_platform`, không có luồng thay thế. MSAL chỉ được `import()` trên Windows.
3. **Graph client** có host cố định, không follow redirect, dựng `Authorization` mỗi request, và
   thử lại READ đúng một lần theo `Retry-After`. Lệnh ghi không bao giờ tự thử lại.
4. **SDP** đi qua Electron `net.fetch` (kho chứng chỉ Windows, nơi có CA nội bộ). Header là
   `authtoken`, redirect bị từ chối. "Kiểm tra kết nối" tra technician theo tên tài khoản; đó vừa là
   phép thử PAT, vừa cho Nexa biết "tôi" là ai.
5. **Ranh giới dữ liệu:** tool `outlook_*`/`teams_*`/`sdp_*` không có trong khối `tools` của provider
   ngoài, và bị từ chối nếu model đoán tên (`INTERNAL_ONLY_TARGET_SYSTEMS`).
6. Preset tăng từ 10 lên 14: `m365-read`, `m365-full`, `sdp-read`, `sdp-full`. Tập vẫn đóng.

## Hệ quả

- Hai module native vào bộ cài (`@azure/msal-node-runtime`, `keytar`). Cả hai là N-API và có bản
  dựng sẵn cho Windows, nên `npmRebuild` vẫn tắt; chúng được `asarUnpack`. MSAL JS được bundle.
- Microsoft 365 không có hàng trong `connections` (không có URL/secret người dùng nhập). Chỉ `sdp`
  được thêm vào `CHECK` của bảng (migration v15).
- Chưa kiểm với tenant và máy chủ SDP thật: OPEN-QUESTIONS N1–N4.

## Phương án bị loại

- Bọc Graph/SDP thành một MCP server stdio cục bộ: thêm tiến trình, thêm lớp tuần tự hoá và thêm
  một chỗ giữ token, chỉ để rồi nói chuyện lại qua đúng interface mà Nexa implement thẳng được.
- Auth-code + loopback qua trình duyệt: không SSO được với tài khoản Windows.
