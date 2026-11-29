import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { buildToolRegistry } from '@nexa/atlassian-mcp-manager'
import { buildRedmineTools, buildXwikiTools } from '@nexa/work-mcp-servers'
import { buildGraphTools } from '@nexa/microsoft-graph'
import { buildSdpTools } from '@nexa/servicedesk-plus'

/**
 * Phản biện trục 5, T1: preview phải hiện MỌI giá trị sắp được gửi (`ToolPreview.payloadFields`,
 * "Mục 4: dữ liệu sẽ được gửi"). Hộp thoại xác nhận chỉ hiện preview — trường nào không có ở đây
 * thì người dùng duyệt mà không thấy.
 *
 * Cách kiểm: sinh input hợp lệ từ chính schema Zod của tool, mỗi chuỗi là một canary duy nhất, rồi
 * đòi mọi canary xuất hiện trong preview. Tool có `prepareWrite` (Nexa tự điền từ dữ liệu đọc được)
 * được kiểm trên payload đã chuẩn bị — đúng thứ sẽ gửi.
 *
 * `KNOWN_INCOMPLETE`: lỗi đã biết, chạy bằng `it.fails`. Sửa xong một tool thì test của nó đỏ —
 * gỡ tool đó khỏi danh sách.
 */
const KNOWN_INCOMPLETE = new Set([
  'jira_create_customer_request',
  'jira_edit_comment',
  'jira_add_worklog',
  'jira_update_proforma_form_answers',
  'jira_create_issue_link',
  'jira_transition_issue',
  'confluence_create_page',
  'confluence_create_page_from_template',
  'confluence_copy_page',
  'confluence_upload_attachment',
  'confluence_upload_attachments',
  'confluence_update_page',
])

const WRITE_TOOLS = [
  ...buildToolRegistry({
    jiraBaseUrl: 'https://jira.example',
    confluenceBaseUrl: 'https://wiki.example',
  }),
  ...buildRedmineTools('https://redmine.example'),
  ...buildXwikiTools('https://xwiki.example'),
  ...buildGraphTools(),
  ...buildSdpTools('https://sdp.example'),
].filter((d) => d.riskLevel !== 'READ')

/** Dữ liệu đọc trước (tên issue/trang/chat) — đủ để mọi preview dựng được. */
const READ_RECORD = {
  id: '19:chat@thread.v2',
  chatType: 'group',
  topic: 'Nhóm dự án',
  summary: 'Issue đang có',
  title: 'Trang đang có',
  fields: { summary: 'Issue đang có' },
  members: [{ userId: 'u1', displayName: 'Người nhận' }],
}

const ctx = {
  actingAccount: 'nguoi.dung',
  targetSystemUrl: 'https://example.test',
  // XWiki ghim phiên bản từ dòng "Version:" của bản đọc dạng text.
  readTool: (name: string) =>
    Promise.resolve(name.startsWith('xwiki') ? 'Version: 1.1\n' : READ_RECORD),
}

/**
 * Trường không cần hiện vì preview đã hiện thứ Nexa ĐỌC được từ nó (cùng nguyên tắc với A1):
 * `chat_id` được `prepareWrite` tra ra tên chat và danh sách thành viên thật.
 */
const RESOLVED_BY_READ: Readonly<Record<string, readonly string[]>> = {
  teams_send_chat_message: ['chat_id'],
}

interface ZodDefLike {
  readonly typeName: string
  readonly [key: string]: unknown
}

/** Chuỗi canary thoả các ràng buộc định dạng hay gặp (khoá Jira, id số, email, URL, chat Teams). */
function canaryString(def: ZodDefLike, n: number): string {
  const checks = (def['checks'] ?? []) as readonly { kind: string; regex?: RegExp }[]
  if (checks.some((c) => c.kind === 'email')) return `canary${n}x@x.example`
  if (checks.some((c) => c.kind === 'url')) return `https://x.example/CANARY${n}X`
  const pattern = checks.find((c) => c.kind === 'regex')?.regex
  const candidates = [
    `CANARY${n}X`,
    `CANARY-${n}`,
    `${n}000${n}`,
    `19:CANARY${n}X@thread.v2`,
    `https://x.example/CANARY${n}X`,
  ]
  return candidates.find((c) => pattern === undefined || pattern.test(c)) ?? candidates[0]!
}

interface Canary {
  readonly field: string
  readonly value: string
}

function sampleInput(schema: z.ZodTypeAny): { input: unknown; canaries: Canary[] } {
  const canaries: Canary[] = []
  let n = 0
  const walk = (s: z.ZodTypeAny, field = ''): unknown => {
    const def = s._def as ZodDefLike
    switch (def.typeName) {
      case 'ZodOptional':
      case 'ZodNullable':
      case 'ZodDefault':
        return walk(def['innerType'] as z.ZodTypeAny, field)
      case 'ZodEffects':
        return walk(def['schema'] as z.ZodTypeAny, field)
      case 'ZodUnion':
        return walk((def['options'] as readonly z.ZodTypeAny[])[0]!, field)
      case 'ZodObject':
        return Object.fromEntries(
          Object.entries((def['shape'] as () => Record<string, z.ZodTypeAny>)()).map(([k, v]) => [
            k,
            walk(v, field === '' ? k : `${field}.${k}`),
          ]),
        )
      case 'ZodArray':
        return [walk(def['type'] as z.ZodTypeAny, field)]
      case 'ZodRecord': {
        const key = `CANARYK${++n}X`
        const value = `CANARYV${n}X`
        canaries.push({ field, value: key }, { field, value })
        return { [key]: value }
      }
      case 'ZodString': {
        const value = canaryString(def, ++n)
        canaries.push({ field, value })
        return value
      }
      case 'ZodNumber':
        return 7
      case 'ZodBoolean':
        return true
      case 'ZodEnum':
        return (def['values'] as readonly string[])[0]
      case 'ZodLiteral':
        return def['value']
      default:
        throw new Error(`sampler chưa hỗ trợ ${def.typeName}`)
    }
  }
  return { input: walk(schema), canaries }
}

describe('preview hiện mọi giá trị sắp gửi (trục 5, T1)', () => {
  it('có đủ tool ghi để kiểm — registry không rỗng', () => {
    expect(WRITE_TOOLS.length).toBeGreaterThan(40)
    for (const name of KNOWN_INCOMPLETE) {
      expect(WRITE_TOOLS.some((d) => d.name === name)).toBe(true)
    }
  })

  for (const tool of WRITE_TOOLS) {
    const run = KNOWN_INCOMPLETE.has(tool.name) ? it.fails : it
    run(tool.name, async () => {
      const { input, canaries } = sampleInput(tool.inputSchema as z.ZodTypeAny)
      const parsed = (tool.inputSchema as z.ZodTypeAny).parse(input) as Record<string, unknown>
      const payload =
        tool.prepareWrite === undefined ? parsed : await tool.prepareWrite(parsed, ctx as never)
      const preview = await tool.buildPreview!(payload as never, ctx as never)
      const shown = JSON.stringify(preview)

      // Canary bị `prepareWrite` thay bằng dữ liệu đọc được thì không còn trong payload — bỏ qua.
      const sent = JSON.stringify(payload)
      const exempt = RESOLVED_BY_READ[tool.name] ?? []
      const hidden = canaries
        .filter((c) => sent.includes(c.value) && !shown.includes(c.value))
        .map((c) => c.field)
        .filter((field) => !exempt.includes(field))
      expect(hidden).toEqual([])
    })
  }
})
