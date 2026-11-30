import { z } from 'zod'
import { THEME_CHOICES } from './ui-constants.js'
export { RETENTION_CHOICES, THEME_CHOICES } from './ui-constants.js'
export type { ThemePreference } from './ui-constants.js'

/**
 * Feature flag cục bộ cho tool/write action (§13.1).
 * Mặc định theo Phụ lục A và khuyến nghị §22.3: Confluence write TẮT trong MVP.
 */
export const featureFlagsSchema = z.object({
  /** Đọc issue/user/field — bao gồm mọi tool Jira READ đơn giản (một issue, một user, một field…). */
  jiraRead: z.boolean().default(true),
  /** Tìm kiếm/liệt kê nhiều đối tượng Jira: issue theo JQL, board, sprint, project, version… */
  jiraSearch: z.boolean().default(true),
  /**
   * Jira Service Management (queue, request type, customer request) — READ.
   *
   * Tách khỏi `jiraRead` có chủ ý: đây là một tính năng riêng (JSM) không phải tổ chức nào cũng
   * dùng, và request/queue có thể chứa dữ liệu khách hàng nhạy cảm hơn issue nội bộ thường.
   *
   * Mặc định BẬT theo yêu cầu 2026-08-22 "full quyền dùng cả 98 tool" — sai lệch có chủ ý so
   * với khuyến nghị §22.3 (mặc định tắt). Xem OPEN-QUESTIONS.md mục G1.
   */
  jiraServiceDesk: z.boolean().default(true),
  jiraCreate: z.boolean().default(true),
  /** Mặc định BẬT — xem ghi chú ở `jiraServiceDesk` và OPEN-QUESTIONS.md mục G1. */
  jiraComment: z.boolean().default(true),
  /**
   * WRITE_LOW mang tính "tổ chức lại" chứ không sửa nội dung issue: watcher, link (issue↔issue,
   * issue↔epic, remote link), thêm/bỏ issue khỏi sprint. Tách khỏi `jiraComment`/`jiraCreate` vì
   * đây là nhóm hành vi khác — không tạo/không viết nội dung, chỉ thay đổi quan hệ.
   *
   * Mặc định BẬT — xem OPEN-QUESTIONS.md mục G1.
   */
  jiraLink: z.boolean().default(true),
  /**
   * WRITE_HIGH — sửa field/sprint/version đã tồn tại. §10.1 gốc khuyến nghị tắt khỏi MVP.
   * Mặc định BẬT — xem OPEN-QUESTIONS.md mục G1.
   */
  jiraUpdate: z.boolean().default(true),
  /**
   * WRITE_HIGH: đổi trạng thái workflow (`transition_issue`), chuyển project (`move_issue`),
   * hoặc xoá quan hệ giữa hai issue (`remove_issue_link`). Tách khỏi `jiraUpdate` vì đây không
   * phải "sửa field" mà là thay đổi có thể kéo theo tác dụng phụ (thông báo, quy tắc workflow,
   * đổi issue key) khó dự đoán hơn một field update thường.
   *
   * Cờ này cũng mở khoá cho `jira_delete_issue` (DESTRUCTIVE) — xem `manager.ts` và
   * OPEN-QUESTIONS.md mục G1. Mặc định BẬT.
   */
  jiraWorkflow: z.boolean().default(true),
  confluenceRead: z.boolean().default(true),
  confluenceSearch: z.boolean().default(true),
  /**
   * WRITE_LOW Confluence: tạo trang, comment, label, upload attachment, copy trang.
   *
   * Trước đây cờ này không điều khiển tool nào (§22.3 ngoài MVP, xem OPEN-QUESTIONS A6). Nay đã
   * nối với các tool WRITE_LOW ở `tool-registry/confluence-write.ts`.
   *
   * Mặc định BẬT theo yêu cầu 2026-08-22 "full quyền dùng cả 98 tool" — sai lệch có chủ ý so
   * với khuyến nghị §22.3 (mặc định tắt). Xem OPEN-QUESTIONS.md mục G1.
   */
  confluenceWrite: z.boolean().default(true),
  /**
   * WRITE_HIGH Confluence: ghi đè nội dung trang (`update_page`, `update_page_section`), di
   * chuyển trang (`move_page`), đổi quyền xem/sửa (`set_page_restrictions`). Tách khỏi
   * `confluenceWrite` vì các hành động này ghi đè hoặc thay đổi quyền truy cập của nội dung đã
   * có, rủi ro cao hơn hẳn việc tạo mới hay thêm comment.
   *
   * Cờ này cũng mở khoá cho `confluence_delete_page`/`confluence_delete_attachment`
   * (DESTRUCTIVE) — xem `manager.ts` và OPEN-QUESTIONS.md mục G1. Mặc định BẬT.
   */
  confluenceWriteHigh: z.boolean().default(true),
  /**
   * Redmine READ: issue, project, version, time entry, wiki, metadata attachment
   * (openspec `add-redmine-xwiki-connectors`). Không gồm `download_attachment`.
   */
  redmineRead: z.boolean().default(true),
  /**
   * Redmine WRITE_LOW: tạo issue, comment, log time, liên kết issue, thêm watcher.
   *
   * Mặc định BẬT để thống nhất với OPEN-QUESTIONS G1 — mọi lời gọi vẫn phải preview + xác nhận.
   * Xem câu hỏi mở O1 của change.
   */
  redmineWrite: z.boolean().default(true),
  /**
   * Redmine WRITE_HIGH: `update_issue` — đổi status, người được giao, hạn, field của issue đã có.
   * Tách khỏi `redmineWrite` cùng lý do `jiraUpdate` tách khỏi `jiraCreate`.
   */
  redmineUpdate: z.boolean().default(true),
  /** XWiki READ: duyệt cây, tìm kiếm, đọc tài liệu, lịch sử, link, attachment văn bản. */
  xwikiRead: z.boolean().default(true),
  /**
   * XWiki WRITE_HIGH: `write_document` (tạo hoặc GHI ĐÈ cả trang) và `edit_document`.
   * Payload thực thi luôn mang `base_version` của bản đã đọc lúc preview, nên một trang bị người
   * khác sửa trong lúc chờ xác nhận sẽ bị XWiki từ chối thay vì ghi đè lặng lẽ.
   */
  xwikiWrite: z.boolean().default(true),
  /** Outlook READ: tìm/đọc mail, liệt kê lịch (openspec `connect-microsoft-365-and-sdp`). */
  outlookRead: z.boolean().default(true),
  /**
   * Outlook WRITE_HIGH: gửi mail mới, trả lời mail.
   *
   * Mặc định TẮT — sai lệch có chủ ý so với G1: đây là kênh nói THAY người dùng với đồng nghiệp và
   * khách hàng, gửi rồi không thu hồi được. Xem câu hỏi mở Q1 của change.
   */
  outlookSend: z.boolean().default(false),
  /** Teams READ: danh sách chat 1-1/nhóm và tin nhắn của một chat. Không có channel. */
  teamsRead: z.boolean().default(true),
  /** Teams WRITE_HIGH: gửi text vào một chat đã có. Mặc định TẮT, cùng lý do `outlookSend`. */
  teamsSend: z.boolean().default(false),
  /** ServiceDesk Plus READ: tìm/đọc request và ghi chú. */
  sdpRead: z.boolean().default(true),
  /** ServiceDesk Plus WRITE_LOW: thêm ghi chú vào request. Mặc định BẬT, thống nhất với G1. */
  sdpWrite: z.boolean().default(true),
  /** ServiceDesk Plus WRITE_HIGH: đổi status/priority/technician của request đã có. */
  sdpUpdate: z.boolean().default(true),
  /** §22.2 A8: mặc định tắt, để IT phân phối tập trung. */
  autoUpdate: z.boolean().default(false),
  /** §8.3: có lưu text đã trích xuất từ file vào DB (đã mã hoá) hay không. */
  storeExtractedText: z.boolean().default(true),
  /** OPEN-QUESTIONS A7: cho phép người dùng tắt lưu lịch sử. */
  storeHistory: z.boolean().default(true),
  /**
   * Thu hẹp danh mục tool gửi cho model theo ngữ cảnh câu hỏi (ADR 0009).
   *
   * BẬT: mỗi lượt chỉ gửi một preset tool (xem `TOOL_PRESET_FLAGS` trong `tools.ts`) thay vì
   * cả 98 tool — tiết kiệm ~50–65% token khối `tools`. Model vẫn lấy được danh mục đầy đủ bằng
   * cách gọi tool meta `nexa_mo_rong_tool`, nên thu hẹp không bao giờ chặn được việc gì.
   *
   * TẮT: gửi toàn bộ tool khả dụng như trước ADR 0009, và không đưa tool meta vào request.
   *
   * Đây KHÔNG phải cờ quyền: nó chỉ đổi cái model *thấy*, không đổi cái được phép *chạy* —
   * `resolveCallable()` vẫn là cổng duy nhất. Tắt cờ không mở thêm quyền nào.
   *
   * IT khoá được cờ này qua `forcedFeatures` trong `resources/policy.json` để rollback toàn
   * tổ chức không cần build lại.
   */
  toolScoping: z.boolean().default(true),
  /**
   * Business Analyst workbench: kho tri thức nghiệp vụ, tài liệu có cấu trúc và tool `nexa_ba_*`
   * (openspec `add-ba-workbench`).
   *
   * Mặc định TẮT. Đây là một bề mặt sản phẩm mới, không phải một tinh chỉnh — cùng lập trường
   * với `proactiveCheckInsEnabled` và `agentCommitmentToolsEnabled`.
   *
   * Cờ này nằm trong `features` chứ không nằm ở tầng `AppSettings` để IT khoá được toàn tổ chức
   * qua `forcedFeatures` trong `resources/policy.json` mà không phải build lại — đúng đường mà
   * `toolScoping` đang dùng.
   *
   * TẮT ⇒ đích Nghiệp vụ không hiện, IPC `ba:*` từ chối, và registry tool BA không được nối vào
   * khối `tools`. Cờ không nới lỏng Confirmation Guard: bật rồi thì mọi tool ghi vẫn phải qua
   * preview và xác nhận.
   */
  baWorkbench: z.boolean().default(false),
  /**
   * Công việc tự động chạy lúc mở app: tải feed RSS/Atom người dùng nhập rồi tóm tắt
   * (openspec `add-startup-tasks`).
   *
   * Mặc định TẮT: đây là bề mặt sản phẩm mới và là kết nối ra internet tới domain do NGƯỜI DÙNG
   * chọn — khác mọi kết nối khác của Nexa, vốn trỏ vào hệ thống của tổ chức. Nằm trong
   * `features` để IT khoá được qua `forcedFeatures`.
   *
   * TẮT ⇒ không tải feed, không gọi model, IPC `startupTasks:*` từ chối, UI ẩn.
   */
  startupTasks: z.boolean().default(false),
  /**
   * Không gian Tự học: lộ trình học từ nguồn người dùng chọn, thẻ ôn và lịch ôn giãn cách
   * (openspec `add-learning-space`).
   *
   * Mặc định TẮT: bề mặt sản phẩm mới, và là đường mới đưa tài liệu/wiki tới model. Nằm trong
   * `features` để IT khoá được qua `forcedFeatures`.
   *
   * TẮT ⇒ không có đích Tự học, không có dòng ôn tập trên Hôm nay, không gọi model, IPC
   * `learning:*` từ chối.
   */
  learningSpace: z.boolean().default(false),
})
export type FeatureFlags = z.infer<typeof featureFlagsSchema>

export const appSettingsSchema = z.object({
  /**
   * Màu giao diện: `light`, `dark` hay `system` (đi theo hệ điều hành).
   *
   * Đây là cấu hình người dùng, KHÔNG phải feature flag — nó không mở hay khoá quyền nào, nên
   * cố ý không nằm trong `features` và IT không ghi đè qua `forcedFeatures`.
   *
   * Mặc định `system`: máy công ty đã có cài đặt sáng/tối của riêng người dùng, và một app đơn lẻ
   * tự chọn ngược lại thì lần đầu mở luôn sai.
   */
  theme: z.enum(THEME_CHOICES).default('system'),
  /** Opt-in hoàn toàn cho proactive check-ins; mặc định không chạy nền. */
  proactiveCheckInsEnabled: z.boolean().default(false),
  /**
   * Cho phép agent ĐỀ XUẤT tạo/cập nhật cam kết từ hội thoại.
   *
   * Mặc định TẮT vì đây là quyền ghi mới cho agent, cùng lập trường với
   * `proactiveCheckInsEnabled`. Tắt cờ ⇒ tool cam kết không có trong khối `tools`, nên model
   * không đề xuất được. Cờ này không nới lỏng Confirmation Guard: bật rồi thì mọi lời gọi vẫn
   * phải qua preview và xác nhận.
   */
  agentCommitmentToolsEnabled: z.boolean().default(false),
  /**
   * Nạp cam kết đang hoạt động vào context để model biết người dùng đang treo việc gì.
   *
   * Mặc định BẬT: đây là quyền ĐỌC để trả lời sát hơn, khác mức rủi ro với quyền ghi ở trên.
   * Với provider ngoài, nội dung cam kết còn phải qua cổng chia sẻ như memory.
   */
  commitmentContextEnabled: z.boolean().default(true),
  /**
   * Bản tin công việc buổi sáng trên Today (openspec `add-daily-briefing`).
   *
   * Mặc định BẬT: nó chỉ đọc cam kết cục bộ và gọi một tool Jira READ mà người dùng đã được cấp
   * quyền từ trước — không mở thêm quyền nào. Tắt cờ ⇒ Today quay lại phần tổng quan cũ và main
   * không gọi Jira cho bản tin nữa.
   */
  dailyBriefingEnabled: z.boolean().default(true),
  /**
   * Cho model viết một đoạn dẫn ngắn phía trên bản tin.
   *
   * Mặc định TẮT, cùng lập trường với `proactiveCheckInsEnabled`: đây mới là chỗ dữ liệu công
   * việc rời máy đi tới model. Đoạn văn không phải nguồn dữ liệu — nó không thêm, bớt, đổi thứ
   * tự hay đổi hạn của mục nào, và bản tin vẫn đầy đủ khi model lỗi.
   */
  dailyBriefingSummaryEnabled: z.boolean().default(false),
  /**
   * Thông báo hệ điều hành cho check-in (openspec `add-os-checkin-notifications`).
   *
   * Mặc định TẮT và là một opt-in RIÊNG bên cạnh `proactiveCheckInsEnabled`: bật nhắc việc
   * trong app không đồng nghĩa với việc cho phép nội dung rời khỏi cửa sổ Nexa. Phải bật cả
   * hai thì mới có thông báo nào được gửi.
   *
   * Tắt cờ đưa hành vi về đúng như trước change này: suggestion chỉ hiện trên màn Hôm nay.
   */
  checkInOsNotificationsEnabled: z.boolean().default(false),
  /**
   * Cho thông báo nêu TÊN cam kết thay vì chỉ nêu số lượng.
   *
   * Mặc định TẮT vì trung tâm thông báo của OS nằm ngoài vùng mã hoá của Nexa: nó hiển thị cả
   * trên màn hình khoá, bị trợ lý đọc to, và trên một số cấu hình Windows còn được đồng bộ sang
   * máy khác. Tên cam kết là kế hoạch công việc nội bộ — cùng loại dữ liệu mà repo đang mã hoá
   * trong SQLite và cố ý không ghi vào activity row.
   *
   * Cờ này KHÔNG tự bật thông báo: nó chỉ đổi nội dung khi `checkInOsNotificationsEnabled` bật.
   */
  notificationShowContent: z.boolean().default(false),
  /**
   * Thu nhỏ cửa sổ thì ẩn xuống tray thay vì xuống taskbar.
   *
   * Mặc định TẮT. Đây là tuỳ chọn cho hành vi MINIMIZE và chỉ vậy: **đóng cửa sổ vẫn thoát app**
   * trên Windows/Linux (`window-all-closed` không đổi một dòng). Ranh giới đó giữ đúng bất biến
   * credential — tiến trình chỉ sống khi người dùng chưa đóng cửa sổ, nên không có tiến trình
   * nền nào ôm credential đã giải mã trong RAM.
   *
   * Muốn được nhắc thì để Nexa ở tray; muốn tắt hẳn thì đóng — và lúc đó Nexa không nhắc được.
   */
  minimizeToTrayEnabled: z.boolean().default(false),
  /** §14: giới hạn MVP 20–30 MB/file. Phụ lục A chốt 30. */
  maxFileSizeMb: z.number().int().min(1).max(100).default(30),
  maxFilesPerRequest: z.number().int().min(1).max(20).default(5),
  /**
   * Trần dung lượng riêng cho ảnh, tính SAU khi gỡ metadata.
   *
   * Thấp hơn `maxFileSizeMb` một cách có chủ ý: văn bản được rút gọn trước khi gửi, còn ảnh
   * thì đi nguyên vẹn — 30 MB base64 là hơn 40 MB trên dây và gần như chắc chắn bị gateway
   * từ chối.
   */
  maxImageSizeMb: z.number().int().min(1).max(20).default(8),
  /** 0 = giữ tới khi người dùng tự xoá (§8.3). */
  historyRetentionDays: z.number().int().min(0).max(3650).default(180),
  /** §8.3: 7–14 ngày. */
  logRetentionDays: z.number().int().min(1).max(90).default(14),
  /** §10.2 "approval có thời hạn ngắn". OPEN-QUESTIONS B8. */
  approvalTtlSeconds: z.number().int().min(15).max(900).default(120),
  /** §9.3 "timeout rõ ràng". */
  llmTimeoutMs: z.number().int().min(5_000).max(600_000).default(120_000),
  toolTimeoutMs: z.number().int().min(1_000).max(300_000).default(60_000),
  /** OPEN-QUESTIONS B3. */
  maxToolIterations: z.number().int().min(1).max(10).default(5),
  /**
   * Model NỘI BỘ (qua LiteLLM) được phép nhận tài liệu (§11.2).
   * Rỗng = không giới hạn — fail-open. OPEN-QUESTIONS A5.
   */
  documentAllowedModels: z.array(z.string()).default([]),
  /**
   * Model của provider NGOÀI được phép nhận tài liệu.
   *
   * Rỗng = KHÔNG model ngoài nào được nhận tài liệu — fail-closed (OPEN-QUESTIONS F1).
   *
   * Tách khỏi `documentAllowedModels` có chủ ý: nếu dùng chung một danh sách thì việc admin
   * thêm một model ngoài vào đó sẽ VÔ TÌNH chặn mọi model nội bộ khác — hai chính sách ngược
   * chiều nhau không thể dùng chung một danh sách.
   *
   * Ghi dạng `provider:modelId` để không nhập nhằng khi cùng model id có ở nhiều provider.
   */
  externalDocumentAllowedModels: z.array(z.string()).default([]),
  /** Hiện cảnh báo dữ liệu trước mỗi lần gửi file (§11.2). */
  warnBeforeSendingDocuments: z.boolean().default(true),
  /**
   * Bỏ qua xác thực chứng chỉ TLS ở chặng **gateway MCP → Jira/Confluence** (ADR-0008).
   *
   * MẶC ĐỊNH TẮT, và cố ý không có cách nào bật ngoài việc người dùng tự tích vào Settings —
   * không đọc từ biến môi trường, không đọc từ policy file. Bật nó là một quyết định phải có
   * người chịu trách nhiệm, nên nó phải là một hành động tường minh trong UI.
   *
   * Vì sao tồn tại: hạ tầng thật đã gặp (ABBANK, 2026-08-03) có Jira/Confluence dùng chứng chỉ
   * do CA nội bộ ký, mà container `mcp-atlassian` phía gateway KHÔNG tin cậy. TLS handshake ở
   * chặng đó thất bại, `/rest/api/2/myself` không gọi được, và `mcp-atlassian` báo lại thành
   * "Invalid header-based Jira token or configuration: Unable to get current user account ID:"
   * — một câu nói về token, không hề nói về chứng chỉ. Mọi tool Jira/Confluence đều lỗi.
   *
   * Cờ này KHÔNG ảnh hưởng chặng Nexa → gateway: chặng đó luôn là HTTPS có xác thực chứng chỉ
   * và không có cờ nào tắt được (`McpHttpClient`). Phạm vi rủi ro vì thế giới hạn ở một chặng
   * trong mạng nội bộ, và cách sửa ĐÚNG vẫn là cài CA nội bộ vào container gateway
   * (`REQUESTS_CA_BUNDLE`/`SSL_CERT_FILE`) rồi tắt cờ này đi.
   */
  mcpGatewaySkipAtlassianTlsVerify: z.boolean().default(false),
  features: featureFlagsSchema.default({}),
})
export type AppSettings = z.infer<typeof appSettingsSchema>

export const DEFAULT_APP_SETTINGS: AppSettings = appSettingsSchema.parse({})

/**
 * Policy do IT ghi đè lúc phân phối (resources/policy.json), người dùng KHÔNG sửa được.
 * Xem OPEN-QUESTIONS D2: đề nghị ATTT bắt buộc điền `allowedDomains`.
 */
export const orgPolicySchema = z.object({
  /** IT có thể tắt hoàn toàn provider OpenAI gọi trực tiếp, kể cả với cấu hình đã lưu từ trước. */
  allowDirectOpenAi: z.boolean().default(true),
  /**
   * Allowlist domain cho mọi kết nối ra ngoài (§5.3, §11.2).
   * Rỗng = không giới hạn (fail-open có chủ ý — xem D2).
   * Hỗ trợ wildcard một cấp: "*.corp.local".
   */
  allowedDomains: z.array(z.string()).default([]),
  /** Khoá không cho người dùng đổi các flag này. */
  lockedFeatures: z.array(z.string()).default([]),
  /** Ghi đè cứng feature flag, thắng cả cấu hình người dùng. */
  forcedFeatures: featureFlagsSchema.partial().default({}),
  /** URL version manifest cho update service. */
  updateManifestUrl: z.string().url().optional(),
  /** Trần retention do tổ chức áp; cấu hình người dùng không được vượt. */
  maxHistoryRetentionDays: z.number().int().min(0).optional(),
  /**
   * App registration Entra của tổ chức cho Microsoft 365 (openspec `connect-microsoft-365-and-sdp`,
   * D2). Cấu hình của tổ chức, không phải của từng người: người dùng không nhập hay sửa được. Thiếu
   * thì mục Microsoft 365 hiện "cần IT cấu hình".
   */
  microsoft365: z
    .object({
      clientId: z.string().uuid(),
      tenantId: z.string().uuid(),
    })
    .optional(),
})
export type OrgPolicy = z.infer<typeof orgPolicySchema>

export const DEFAULT_ORG_POLICY: OrgPolicy = orgPolicySchema.parse({})

/**
 * Cấu hình MCP Atlassian. Command cấu hình được để đổi package không phải sửa code
 * (OPEN-QUESTIONS A4 — package cụ thể CHƯA được chốt).
 */
export const mcpServerSpecSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  /**
   * Biến môi trường tĩnh. Credential KHÔNG nằm ở đây — được main process tiêm
   * lúc spawn, sau khi giải mã (§4.2).
   */
  env: z.record(z.string()).default({}),
  /** Thư mục làm việc của child process. */
  cwd: z.string().optional(),
  startupTimeoutMs: z.number().int().min(1_000).max(120_000).default(30_000),
})
export type McpServerSpec = z.infer<typeof mcpServerSpecSchema>
