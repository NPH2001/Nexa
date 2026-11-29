# Phản biện trục 7 — Phạm vi và quy trình

- Ngày: 2026-11-29 · Nhánh: `feat/connect-m365-sdp` (sau commit `0294dbe`)
- Phạm vi: phạm vi đang có so với phạm vi MVP (`design-doc-v1.1.md` §2), mặc định khi xuất xưởng,
  và quy trình đưa thay đổi vào repo. Đây là trục cuối; nó nhìn lại sáu trục trước.
- Trạng thái: **chưa sửa gì.** P1 là rủi ro đã được chấp nhận — G1 được xác nhận giữ nguyên ngày
  2026-11-29 sau phản biện. P3 đã làm (ADR 0014). P2, P4 cần quyết định của người làm sản phẩm, không phải bản vá.

## Tóm tắt

| #   | Mức | Phát hiện                                                                                               |
| --- | --- | ------------------------------------------------------------------------------------------------------- |
| P1  | ⚪  | Mặc định bật mọi tool ghi — kể cả hai tool xoá vĩnh viễn — và cho phép OpenAI trực tiếp                 |
| P2  | 🟠  | Phạm vi đã vượt xa MVP trong khi chưa tích hợp nào chạy với hệ thống thật; rủi ro tập trung ở phần vượt |
| P3  | ✅  | Tích hợp ChatGPT/Codex vào repo không qua openspec hay ADR — và là vùng có nhiều phát hiện nhất         |
| P4  | 🟡  | Đơn vị review quá lớn: một commit 206 file, nhánh hiện tại 332 file so với `main`                       |

## P1 ⚪ Mặc định là bề mặt lớn nhất — rủi ro đã chấp nhận (G1)

`featureFlagsSchema.parse({})` — thứ mọi máy nhận khi không có `policy.json` hoặc người dùng chưa
đổi gì — bật:

- **Mọi nhóm ghi**: `jiraCreate`, `jiraComment`, `jiraLink`, `jiraUpdate`, `jiraWorkflow`,
  `confluenceWrite`, `confluenceWriteHigh`, `redmineWrite`, `redmineUpdate`, `xwikiWrite`,
  `sdpWrite`, `sdpUpdate`. Chỉ `outlookSend` và `teamsSend` tắt.
- Trong đó có **hai tool `DESTRUCTIVE`**: `jira_delete_issue` (`jiraWorkflow`) và
  `confluence_delete_page`, `confluence_delete_attachment` (`confluenceWriteHigh`). Tool cuối là
  tool mà trục 2 ghi nhận Nexa **không đọc được tên file** sẽ bị xoá.
- `orgPolicySchema`: `allowDirectOpenAi: true` — thiếu `policy.json` thì OpenAI trực tiếp và
  ChatGPT được phép.

Đối chiếu:

- MVP (§2.1) chỉ có **tạo** Jira issue sau xác nhận; mọi ghi khác nằm ngoài.
- `pre-pilot-checklist.md`: "Hai mục ⚠️ là lý do **chưa nên bật tool write cho người dùng thật**".
- `it-deployment.md` khuyên IT ép tắt `confluenceWrite`, `jiraUpdate` qua `forcedFeatures` — tức an
  toàn phụ thuộc vào việc IT nhớ viết đúng file đó.

**Đây là quyết định có chủ ý, không phải sơ suất.** `OPEN-QUESTIONS.md` G1: ngày 2026-08-22 chủ sở
hữu sản phẩm yêu cầu "full quyền sử dụng 98 tool", được hỏi rõ phạm vi, và chọn phương án rộng
nhất — đổi mặc định trong code **và** mở khoá tool DESTRUCTIVE. G1 tự ghi rằng điều này trái §22.3
và §10.1. (Bản đầu của báo cáo này viết P1 như một thiếu sót; đã sửa.)

Điều phản biện này thêm vào là **bằng chứng mới từ sau quyết định G1**: hộp thoại xác nhận — lớp
bảo vệ duy nhất mà G1 dựa vào ("mọi lời gọi ghi vẫn phải qua preview và xác nhận") — đã ẩn trường
ở 12 tool ghi (T1), từng chỉ hiện ID thô khi xoá (A1), và renderer từng tự duyệt được (A3). Các lỗi
đó đã sửa, nhưng chúng cho thấy giả định của G1 chưa được kiểm khi G1 được quyết.

Trục 2 (A6) đã ghi nhận một nửa chuyện này — mặc định không nhất quán giữa gửi mail và xoá
Jira/Confluence. P1 là bức tranh đầy đủ: không chỉ không nhất quán, mà mặc định là bề mặt lớn nhất.

Một `policy.json` bị quên, sai đường dẫn hay thiếu một khoá cho ra cấu hình **rộng nhất**, không
phải hẹp nhất. (File có mà sai schema thì ngược lại — Nexa tắt OpenAI; chiều fail-safe chỉ có ở
nhánh đó.)

**Kết luận 2026-11-29:** đã đưa bằng chứng trên cho chủ sở hữu sản phẩm; **G1 được giữ nguyên**.
Không đổi code. Phương án đã cân nhắc và không chọn, ghi lại để lần xem xét sau khỏi phải dựng lại:
đảo mặc định — bật đúng tập MVP (`jiraRead`, `jiraSearch`,
`confluenceRead`, `confluenceSearch`, `jiraCreate`), tắt mọi nhóm ghi khác và mọi tool
`DESTRUCTIVE`; `allowDirectOpenAi` mặc định `false`. Tổ chức muốn rộng hơn thì bật qua
`policy.json` — mở rộng là hành động có chủ ý, thu hẹp không còn phụ thuộc vào trí nhớ. Kèm một
test khẳng định "không tool `DESTRUCTIVE` nào bật theo mặc định".

## P2 🟠 Phạm vi vượt MVP, xác minh thật bằng không

Ngoài MVP, repo đã có: 40 tool ghi Atlassian (MVP: 1), Redmine, XWiki, Outlook, Teams,
ServiceDesk Plus, OpenAI trực tiếp, ChatGPT qua Codex, BA Workbench, sơ đồ kiến trúc, công việc tự
động lúc mở app, memory, cam kết, nhắc việc chủ động, agent tuỳ chỉnh, checklist chứng từ ngân hàng.
"Workflow tự động phức tạp" nằm trong mục **ngoài phạm vi** (§2.2); startup tasks và nhắc việc chủ
động là bước đầu của nó.

Cùng lúc đó:

- Sáu openspec change đang mở chỉ còn đúng một loại việc: **chạy với hệ thống thật** (SDP, Windows
  - tài khoản tổ chức, Redmine, draw.io, mở rộng tool). Trừ phần ảnh của BA Workbench chờ ATTT,
    không task nào còn là viết code.
- Pre-pilot checklist 2/10. Chưa tích hợp nào — kể cả Jira trong MVP — chạy với hệ thống thật.

Sáu trục phản biện cho thấy rủi ro nằm ở đâu. Xếp 23 phát hiện có mã (trừ hai mục ⚪ chỉ ghi
nhận, K5 và T3; A6 tính vào P1):

| Nằm ở                          | Phát hiện                                                  |
| ------------------------------ | ---------------------------------------------------------- |
| **Ngoài MVP** (15)             | F1, F2, F3, A1, A2, A3, A4, A5, S1, S2, K1, K2, K3, K4, T1 |
| Trong MVP / nền tảng chung (8) | F4, F5, F6, S3, T2, O1, O2, O3                             |

Hai phát hiện được xếp 🔴 lúc phát hiện — S1 và T1 — đều nằm ở phần vượt MVP. Cụ thể hơn: tool
ghi duy nhất thuộc MVP, `jira_create_issue`, **đạt** test preview của trục 5; 12 tool không đạt
đều là tool ngoài MVP.

**Đề xuất:** đóng băng phạm vi tới pilot. Pilot với tập MVP (P1), chạy nốt các task "chạy thật"
cho Jira/Confluence trước; tính năng ngoài MVP vào pilot từng cái, sau khi task chạy thật của nó
xong.

## P3 ✅ Tính năng không qua quy trình

Repo có quy trình rõ: openspec change (proposal → design → spec → tasks) và ADR cho quyết định kiến
trúc. Nơi quy trình được dùng, nó bắt được rủi ro từ trước — ví dụ design của
`connect-microsoft-365-and-sdp` đã có D9 (Outlook/Teams/SDP chỉ tới model nội bộ) trước khi viết
code.

Tích hợp ChatGPT/Codex là ngoại lệ: không có change, spec hay ADR riêng; nó vào repo trong commit
`63d4a38 feat(ba): dựng BA Workbench giai đoạn 1 và tài khoản ChatGPT/Codex`. Đây là một tiến
trình con bên thứ ba, có shell, có MCP, có OAuth riêng — đúng loại quyết định ADR sinh ra để ghi.
Riêng nó sinh ra năm phát hiện: F1 (Codex chạy được lệnh shell; prompt là hàng rào duy nhất), S1,
S2 (token và prompt dạng rõ ngoài mọi lớp mã hoá), K2 (pipeline chat thứ hai), K3 (cổng policy rải
rác).

**Đề xuất:** viết ADR cho ChatGPT/Codex ghi lại các quyết định đã phải đưa ra sau sự việc trong lượt
phản biện này (`CODEX_HOME` riêng, tắt tool chạy lệnh, allowlist item, dọn dữ liệu mỗi phiên, keyring
chờ Windows). Và một quy tắc trong `CONTRIBUTING.md`: tích hợp một tiến trình hay dịch vụ bên ngoài
mới thì phải có openspec change.

**Đã làm:** ADR 0014 (`docs/architecture/adr/0014-chatgpt-via-codex-app-server.md`) — bối cảnh,
tám quyết định, phương án đã loại, và bảng việc còn mở (token keyring, log trong phiên, K2).
Quyết định 8 — ghim dòng phiên bản Codex — lộ ra khi viết ADR và đã làm cùng lượt. `CONTRIBUTING.md` có quy tắc: tiến trình/dịch vụ ngoài mới cần openspec change,
và ADR nếu thêm đường dữ liệu ra khỏi máy.

## P4 🟡 Đơn vị review quá lớn

- `5cc9471 Adding code`: 206 file, +21 466 dòng, không mô tả. `d24e73a Adding ui ux`: 59 file.
- Nhánh hiện tại hơn `main` 332 file, +23 865 dòng. Trong lịch sử chỉ có hai pull request (#1, #2).
- Lượt phản biện này là lần đầu phần lớn code được đọc với con mắt đối kháng — sau khi đã viết xong.

Một diff hai mươi nghìn dòng không review được, nên nó không được review. **Đề xuất:** một pull
request cho mỗi openspec change, review trước khi merge. Nhánh hiện tại tách được theo commit đã
có: M365/SDP, sơ đồ kiến trúc, startup tasks, rồi các bản sửa phản biện.

Ghi chú nhỏ: hai change đã archive còn task chưa làm — `add-startup-tasks` 6.3 (chạy thật qua proxy
công ty) và `add-memory` 8.4. Archive nên nghĩa là xong, kể cả phần chạy thật.

## Những gì đã đứng vững

- **AGENTS.md được tuân thủ trong code:** mọi thay đổi hành vi có test; CI chạy lint, typecheck,
  unit, E2E Linux + Windows, audit dependency, license, SBOM.
- **openspec, nơi được dùng, làm đúng việc:** design ghi quyết định có đánh số (D1, D2, …), task có
  tiêu chí kiểm, và những gì chưa xác minh được ghi trung thực là chưa xác minh — kể cả trong
  pre-pilot checklist.
- **Tài liệu nói thật:** checklist tự hạ trạng thái, threat model ghi giới hạn, release-recall ghi
  rõ "chưa diễn tập lần nào". Phần lớn phát hiện của sáu trục là khoảng cách giữa tài liệu đúng và
  một chỗ code chưa theo kịp, không phải tài liệu sai.
