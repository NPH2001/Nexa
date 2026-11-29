# ADR — Architecture Decision Records

Mỗi file ghi một quyết định kiến trúc: bối cảnh, lựa chọn, hệ quả.

**Trạng thái: 1/10 đã được chốt.** Chín ADR còn lại vẫn là `Đề xuất` — chúng là giả định tôi đã
dùng để viết code, không phải quyết định đã được tổ chức thông qua.
Câu hỏi tương ứng nằm ở [`docs/OPEN-QUESTIONS.md`](../../OPEN-QUESTIONS.md).

| ADR | Chủ đề | Trạng thái | Câu hỏi liên quan |
|---|---|---|---|
| [0001](0001-electron-monorepo.md) | Electron + React + monorepo source-only | Đề xuất | §22.2 Tauri evaluation |
| [0002](0002-field-level-encryption.md) | AES-256-GCM per-field thay vì SQLCipher | Đề xuất | A2 🔴 |
| [0003](0003-sqlite-driver-abstraction.md) | `node:sqlite` là driver duy nhất; bỏ native module | ✅ **Đã chấp nhận** 2026-08-01 | E1 |
| [0004](0004-mcp-stdio-only.md) | Chỉ dùng MCP stdio, không dùng localhost HTTP | Đề xuất — bổ sung bởi 0008 | A4 🔴, D1 |
| [0005](0005-search-decrypt-and-scan.md) | Tìm kiếm bằng decrypt-and-scan có giới hạn | Đề xuất | A9 🔴 |
| [0006](0006-tool-calling-loop.md) | Ràng buộc vòng lặp tool-calling | Đề xuất | B3 |
| [0007](0007-approval-binding.md) | Approval gắn payload hash, dùng một lần | Đề xuất | B7, B8 |
| [0008](0008-controlled-http-mcp-transport.md) | Thêm transport HTTP remote cho MCP Atlassian, có kiểm soát | Đề xuất | A4 🔴 |
| [0009](0009-tool-preset-scoping.md) | Thu hẹp danh mục tool theo ngữ cảnh bằng preset cố định | Đề xuất — mở rộng bởi 0010 | H1 |
| [0010](0010-multi-mcp-router.md) | Nhiều MCP server HTTP qua một router: Redmine và XWiki | Đề xuất | M1, M2, M3 |
| [0011](0011-custom-agent-tool-ceiling.md) | Agent tuỳ biến: trần tool là phép giao trong tập preset đóng | Đề xuất | — |
| [0012](0012-direct-rest-tool-source-and-wam.md) | Nguồn tool REST trực tiếp (Graph, SDP) và SSO Microsoft 365 qua WAM | Đề xuất | N1–N4 |
| [0013](0013-landscape-diagram-svg.md) | Sơ đồ kiến trúc hệ thống vẽ bằng SVG tự dựng (thay D8 riêng cho sơ đồ kiến trúc) | Đề xuất | — |
| [0014](0014-chatgpt-via-codex-app-server.md) | Chat qua tài khoản ChatGPT bằng Codex app-server — kênh văn bản thuần | Đề xuất (ghi sau sự việc) | F1, S1, S2, K2, K3 |

## Cách dùng

Khi một quyết định được chốt, đổi `Trạng thái: Đề xuất` thành `Trạng thái: Đã chấp nhận —
<tên người chốt>, <ngày>`. Nếu chốt khác đi, thêm ADR mới thay thế và đánh dấu ADR cũ là
`Bị thay thế bởi <số>` — không sửa nội dung ADR cũ.
