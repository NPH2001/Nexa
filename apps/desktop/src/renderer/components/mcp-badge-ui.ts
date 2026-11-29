import type { McpStatusEvent } from '@nexa/shared-types/renderer'

/**
 * Nhãn trạng thái Jira/Confluence ở chân sidebar. `short` vừa một dòng ở độ rộng sidebar mặc định;
 * `full` là câu đầy đủ cho trình đọc màn hình và tooltip. Nghĩa luôn nằm ở chữ, không chỉ ở màu chấm.
 */
export function mcpBadgeText(status: McpStatusEvent | null): { short: string; full: string } {
  const state = status?.state ?? 'stopped'
  const tools = String(status?.toolCount ?? 0)
  switch (state) {
    case 'ready':
      return {
        short: `Jira/Confluence · ${tools} công cụ`,
        full: `Jira/Confluence sẵn sàng (${tools} công cụ)`,
      }
    case 'starting':
      return { short: 'Jira/Confluence · đang kết nối', full: 'Đang kết nối Jira/Confluence…' }
    case 'error':
      return { short: 'Jira/Confluence · lỗi kết nối', full: 'Không kết nối được Jira/Confluence' }
    default:
      return { short: 'Jira/Confluence · chưa cấu hình', full: 'Chưa cấu hình Jira/Confluence' }
  }
}
