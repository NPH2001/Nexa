import { z } from 'zod'
import {
  ERROR_CODES,
  NexaError,
  type FeatureFlags,
  type LookupContext,
  type McpTargetSystem,
  type PreviewContext,
  type RiskLevel,
  type ToolDefinition,
  type ToolPreview,
  type ToolResultSummary,
  type UncertainLookupResult,
} from '@nexa/shared-types'
import {
  asRecord,
  parseJsonish,
  summarizeModelText,
  truncateField,
} from '@nexa/atlassian-mcp-manager'
import {
  bool,
  clipText,
  htmlToText,
  int,
  paramsJsonSchema,
  paramsSchema,
  req,
  str,
  type DirectToolExecutor,
  type ParamSpec,
  type ParamTable,
} from '@nexa/work-mcp-servers'
import type { GraphClient } from './graph-client.js'

/** URL web dùng cho dòng "hệ thống đích" của preview — người dùng nhận ra ngay đây là đâu. */
export const OUTLOOK_WEB_URL = 'https://outlook.office.com'
export const TEAMS_WEB_URL = 'https://teams.microsoft.com'

const MAX_MAIL_BODY_CHARS = 6_000
const MAX_PREVIEW_CHARS = 300
const MAX_CHAT_MESSAGE_CHARS = 1_500
/** Trần nội dung do model soạn. */
const MAX_MAIL_INPUT = 20_000
const MAX_CHAT_INPUT = 4_000
const MAX_EVENT_RANGE_DAYS = 31

interface GraphToolSpec {
  readonly name: string
  readonly system: McpTargetSystem
  readonly risk: RiskLevel
  readonly flag: keyof FeatureFlags
  readonly description: string
  readonly params: ParamTable
  readonly run: (client: GraphClient, args: Record<string, unknown>) => Promise<unknown>
  readonly summarize: (raw: unknown) => ToolResultSummary
  readonly prepareWrite?: ToolDefinition['prepareWrite']
  readonly buildPreview?: ToolDefinition['buildPreview']
  readonly lookupResult?: ToolDefinition['lookupResult']
}

// ── Tham số ──────────────────────────────────────────────────────────────

/** Id của Graph là base64url-ish; chặn ký tự đường dẫn để id không thể đổi endpoint. */
const MESSAGE_ID = req(
  str('Id mail (lấy từ outlook_search_messages)', { max: 512, pattern: '[A-Za-z0-9=_+-]+' }),
)
const CHAT_ID = req(
  str('Id chat Teams (lấy từ teams_list_chats), dạng "19:…"', {
    max: 300,
    pattern: '19:[A-Za-z0-9_.@:-]+',
  }),
)
const DATE = (description: string): ParamSpec =>
  req(str(description, { max: 10, pattern: '\\d{4}-\\d{2}-\\d{2}' }))
const EMAILS = (description: string, required: boolean): ParamSpec => ({
  type: 'array',
  description,
  required,
  items: { type: 'string', format: 'email' },
  itemSchema: z.string().email().max(320),
  maxItems: 50,
})
const FOLDER: ParamSpec = {
  type: 'string',
  description: 'Chỉ tìm trong một thư mục: "inbox" hoặc "sentitems" (mặc định: mọi thư mục)',
  enum: ['inbox', 'sentitems'],
}

// ── Rút gọn kết quả ──────────────────────────────────────────────────────

function emailOf(value: unknown): string | null {
  const address = asRecord(asRecord(value)?.['emailAddress'])
  if (address === null) return null
  const name = typeof address['name'] === 'string' ? address['name'] : ''
  const mail = typeof address['address'] === 'string' ? address['address'] : ''
  return name !== '' && mail !== '' && name !== mail ? `${name} <${mail}>` : mail || name || null
}

function emailsOf(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).map(emailOf).filter((e): e is string => e !== null)
}

function compactMessage(raw: unknown, withBody: boolean): Record<string, unknown> {
  const m = asRecord(raw) ?? {}
  const body = asRecord(m['body'])
  const content = typeof body?.['content'] === 'string' ? body['content'] : ''
  const text = body?.['contentType'] === 'html' ? htmlToText(content) : content.trim()
  return {
    id: m['id'] ?? null,
    subject: m['subject'] ?? null,
    from: emailOf(m['from']),
    received: m['receivedDateTime'] ?? null,
    is_read: m['isRead'] ?? null,
    importance: m['importance'] ?? null,
    ...(withBody
      ? {
          to: emailsOf(m['toRecipients']),
          cc: emailsOf(m['ccRecipients']),
          body: clipText(text, MAX_MAIL_BODY_CHARS),
        }
      : { preview: clipText(String(m['bodyPreview'] ?? ''), MAX_PREVIEW_CHARS) }),
  }
}

function valuesOf(raw: unknown): unknown[] {
  const value = parseJsonish(raw)?.['value']
  return Array.isArray(value) ? value : []
}

function nextLinkNote(raw: unknown): Partial<ToolResultSummary> {
  return typeof parseJsonish(raw)?.['@odata.nextLink'] === 'string'
    ? {
        incomplete: true,
        completenessNote: 'Còn kết quả chưa lấy; thu hẹp điều kiện hoặc tăng top.',
      }
    : {}
}

function summarizeMessages(raw: unknown): ToolResultSummary {
  const messages = valuesOf(raw).map((m) => compactMessage(m, false))
  return {
    ...summarizeModelText(JSON.stringify(messages)),
    forUser: `${String(messages.length)} mail`,
    ...nextLinkNote(raw),
  }
}

function summarizeMessage(raw: unknown): ToolResultSummary {
  const record = parseJsonish(raw) ?? {}
  const message = compactMessage(record, true)
  const link = typeof record['webLink'] === 'string' ? record['webLink'] : undefined
  return {
    ...summarizeModelText(JSON.stringify(message)),
    forUser: `Mail — ${String(message['subject'] ?? '')}`,
    ...(link !== undefined && link.startsWith('https://') ? { targetUrl: link } : {}),
  }
}

function dateTimeOf(value: unknown): string | null {
  const dt = asRecord(value)?.['dateTime']
  return typeof dt === 'string' ? dt : null
}

export function compactEvent(raw: unknown): Record<string, unknown> {
  const e = asRecord(raw) ?? {}
  return {
    id: e['id'] ?? null,
    subject: e['subject'] ?? null,
    start: dateTimeOf(e['start']),
    end: dateTimeOf(e['end']),
    all_day: e['isAllDay'] ?? false,
    location: asRecord(e['location'])?.['displayName'] ?? null,
    organizer: emailOf(e['organizer']),
    online: e['isOnlineMeeting'] ?? false,
    cancelled: e['isCancelled'] ?? false,
    show_as: e['showAs'] ?? null,
  }
}

function summarizeEvents(raw: unknown): ToolResultSummary {
  const events = valuesOf(raw).map(compactEvent)
  return {
    ...summarizeModelText(JSON.stringify(events)),
    forUser: `${String(events.length)} sự kiện`,
    ...nextLinkNote(raw),
  }
}

function memberNames(chat: Record<string, unknown>): string[] {
  return (Array.isArray(chat['members']) ? chat['members'] : [])
    .map((m) => asRecord(m)?.['displayName'])
    .filter((n): n is string => typeof n === 'string' && n !== '')
}

function memberIds(chat: Record<string, unknown>): string[] {
  return (Array.isArray(chat['members']) ? chat['members'] : [])
    .map((m) => asRecord(m)?.['userId'])
    .filter((id): id is string => typeof id === 'string' && id !== '')
    .sort()
}

/** Chỉ chat 1-1 và chat nhóm (spec Teams) — chat của cuộc họp bị loại. */
function isPersonalChat(chat: Record<string, unknown>): boolean {
  return chat['chatType'] === 'oneOnOne' || chat['chatType'] === 'group'
}

export function compactChat(raw: unknown): Record<string, unknown> {
  const c = asRecord(raw) ?? {}
  const last = asRecord(c['lastMessagePreview'])
  const lastBody = asRecord(last?.['body'])
  const topic = typeof c['topic'] === 'string' && c['topic'] !== '' ? c['topic'] : null
  return {
    id: c['id'] ?? null,
    type: c['chatType'] ?? null,
    title: topic ?? memberNames(c).join(', '),
    members: memberNames(c),
    last_message_at: last?.['createdDateTime'] ?? c['lastUpdatedDateTime'] ?? null,
    last_message_from: asRecord(asRecord(last?.['from'])?.['user'])?.['displayName'] ?? null,
    last_message:
      typeof lastBody?.['content'] === 'string'
        ? clipText(htmlToText(lastBody['content']), MAX_PREVIEW_CHARS)
        : null,
  }
}

function chatsOf(raw: unknown): Record<string, unknown>[] {
  const record = parseJsonish(raw) ?? {}
  // Một chat (lọc theo chat_id) hoặc danh sách.
  const list = Array.isArray(record['value'])
    ? record['value']
    : record['id'] !== undefined
      ? [record]
      : []
  return list.map((c) => asRecord(c) ?? {}).filter(isPersonalChat)
}

function summarizeChats(raw: unknown): ToolResultSummary {
  const chats = chatsOf(raw).map(compactChat)
  return {
    ...summarizeModelText(JSON.stringify(chats)),
    forUser: `${String(chats.length)} cuộc chat`,
  }
}

export function compactChatMessage(raw: unknown): Record<string, unknown> | null {
  const m = asRecord(raw) ?? {}
  // Bỏ tin hệ thống (thêm thành viên, đổi tên…) và tin đã xoá.
  if (
    m['messageType'] !== 'message' ||
    (m['deletedDateTime'] !== null && m['deletedDateTime'] !== undefined)
  ) {
    return null
  }
  const body = asRecord(m['body'])
  const content = typeof body?.['content'] === 'string' ? body['content'] : ''
  return {
    id: m['id'] ?? null,
    from: asRecord(asRecord(m['from'])?.['user'])?.['displayName'] ?? null,
    sent: m['createdDateTime'] ?? null,
    text: clipText(
      body?.['contentType'] === 'html' ? htmlToText(content) : content.trim(),
      MAX_CHAT_MESSAGE_CHARS,
    ),
  }
}

function summarizeChatMessages(raw: unknown): ToolResultSummary {
  const messages = valuesOf(raw)
    .map(compactChatMessage)
    .filter((m): m is Record<string, unknown> => m !== null)
  return {
    ...summarizeModelText(JSON.stringify(messages)),
    forUser: `${String(messages.length)} tin nhắn`,
  }
}

// ── Truy vấn ─────────────────────────────────────────────────────────────

function pathId(value: unknown, pattern: RegExp, name: string): string {
  const id = String(value ?? '')
  if (!pattern.test(id)) {
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, { safeDetail: `invalid ${name}` })
  }
  return encodeURIComponent(id)
}
const messagePath = (v: unknown): string => pathId(v, /^[A-Za-z0-9=_+-]{1,512}$/, 'message_id')
const chatPath = (v: unknown): string => pathId(v, /^19:[A-Za-z0-9_.@:-]{1,300}$/, 'chat_id')

const MESSAGE_LIST_SELECT = 'id,subject,from,receivedDateTime,isRead,importance,bodyPreview'
const EVENT_SELECT =
  'id,subject,start,end,isAllDay,location,organizer,isOnlineMeeting,isCancelled,showAs'
const TEXT_BODY = { prefer: 'outlook.body-content-type="text"' }

/** Tham số tìm mail; dùng chung cho tool chat, bản tin và tra cứu Sent Items. */
export function buildMessageSearch(opts: {
  readonly query?: string
  readonly unreadOnly?: boolean
  readonly receivedAfter?: string
  readonly top: number
}): Record<string, string | number> {
  const base = { $select: MESSAGE_LIST_SELECT, $top: opts.top }
  // $search của Graph không đi chung $filter/$orderby trên messages: có từ khoá thì chỉ tìm.
  if (opts.query !== undefined && opts.query !== '') {
    return { ...base, $search: `"${opts.query.replaceAll('"', ' ')}"` }
  }
  const filters: string[] = []
  if (opts.receivedAfter !== undefined) filters.push(`receivedDateTime ge ${opts.receivedAfter}`)
  if (opts.unreadOnly === true) filters.push('isRead eq false')
  return {
    ...base,
    $orderby: 'receivedDateTime desc',
    ...(filters.length > 0 ? { $filter: filters.join(' and ') } : {}),
  }
}

/** Ngày YYYY-MM-DD theo giờ máy → ISO UTC. Graph đọc thời điểm không offset là UTC. */
export function localDayStart(date: string): string {
  return new Date(`${date}T00:00:00`).toISOString()
}
export function localDayEnd(date: string): string {
  return new Date(`${date}T23:59:59.999`).toISOString()
}

export function buildEventRange(
  startDate: string,
  endDate: string,
): Record<string, string | number> {
  const start = new Date(`${startDate}T00:00:00`).getTime()
  const end = new Date(`${endDate}T00:00:00`).getTime()
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
      safeDetail: 'end_date must not be before start_date',
    })
  }
  if ((end - start) / 86_400_000 > MAX_EVENT_RANGE_DAYS) {
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
      safeDetail: `range over ${String(MAX_EVENT_RANGE_DAYS)} days`,
    })
  }
  return {
    startDateTime: localDayStart(startDate),
    endDateTime: localDayEnd(endDate),
    $select: EVENT_SELECT,
    $orderby: 'start/dateTime',
    $top: 100,
  }
}

function recipients(list: unknown): { emailAddress: { address: string } }[] {
  return (Array.isArray(list) ? list : []).map((address) => ({
    emailAddress: { address: String(address) },
  }))
}

/** Thành viên chat hiện tại (userId, đã sắp) — dùng để chốt và đối chiếu lúc gửi (spec Teams). */
async function currentMemberIds(client: GraphClient, chatId: unknown): Promise<string[]> {
  const body = await client.get(`chats/${chatPath(chatId)}/members`)
  return memberIds({ members: body['value'] })
}

// ── Danh mục ─────────────────────────────────────────────────────────────

const SPECS: readonly GraphToolSpec[] = [
  {
    name: 'outlook_search_messages',
    system: 'outlook',
    risk: 'READ',
    flag: 'outlookRead',
    description:
      'Tìm mail trong hộp thư Outlook của tôi, mới nhất trước. Có "query" thì tìm theo từ khoá (khi đó bỏ qua unread_only/received_after).',
    params: {
      query: str('Từ khoá tìm trong tiêu đề, người gửi, nội dung', { max: 200 }),
      folder: FOLDER,
      unread_only: bool('Chỉ mail chưa đọc'),
      received_after: str(
        'Chỉ mail nhận sau thời điểm này (ISO 8601, ví dụ 2026-11-29T00:00:00Z)',
        {
          max: 30,
          pattern: '\\d{4}-\\d{2}-\\d{2}T[0-9:.]+(Z|[+-]\\d{2}:\\d{2})',
        },
      ),
      top: int('Số mail tối đa (mặc định 20)', { min: 1, max: 50 }),
    },
    run: (client, args) => {
      const folder =
        args['folder'] === 'inbox' || args['folder'] === 'sentitems' ? args['folder'] : null
      return client.get(
        folder === null ? 'me/messages' : `me/mailFolders/${folder}/messages`,
        buildMessageSearch({
          ...(typeof args['query'] === 'string' ? { query: args['query'] } : {}),
          unreadOnly: args['unread_only'] === true,
          ...(typeof args['received_after'] === 'string'
            ? { receivedAfter: args['received_after'] }
            : {}),
          top: typeof args['top'] === 'number' ? args['top'] : 20,
        }),
      )
    },
    summarize: summarizeMessages,
  },
  {
    name: 'outlook_get_message',
    system: 'outlook',
    risk: 'READ',
    flag: 'outlookRead',
    description:
      'Đọc một mail Outlook theo id: người gửi, người nhận, nội dung dạng text (đã cắt nếu dài).',
    params: { message_id: MESSAGE_ID },
    run: (client, args) =>
      client.get(
        `me/messages/${messagePath(args['message_id'])}`,
        {
          $select:
            'id,subject,from,toRecipients,ccRecipients,receivedDateTime,isRead,importance,body,webLink',
        },
        TEXT_BODY,
      ),
    summarize: summarizeMessage,
  },
  {
    name: 'outlook_list_events',
    system: 'outlook',
    risk: 'READ',
    flag: 'outlookRead',
    description: `Liệt kê sự kiện lịch Outlook của tôi từ ngày start_date đến hết ngày end_date (giờ máy, tối đa ${String(MAX_EVENT_RANGE_DAYS)} ngày).`,
    params: {
      start_date: DATE('Ngày bắt đầu, YYYY-MM-DD'),
      end_date: DATE('Ngày kết thúc (tính cả ngày này), YYYY-MM-DD'),
    },
    run: (client, args) =>
      client.get(
        'me/calendarView',
        buildEventRange(String(args['start_date']), String(args['end_date'])),
      ),
    summarize: summarizeEvents,
  },
  {
    name: 'teams_list_chats',
    system: 'teams',
    risk: 'READ',
    flag: 'teamsRead',
    description:
      'Liệt kê chat Teams 1-1 và chat nhóm của tôi, mới hoạt động trước, kèm tin cuối. Không đọc được channel. Truyền chat_id để lấy đúng một chat.',
    params: {
      chat_id: { ...CHAT_ID, required: false },
      top: int('Số chat tối đa (mặc định 20)', { min: 1, max: 50 }),
    },
    run: (client, args) =>
      typeof args['chat_id'] === 'string'
        ? client.get(`me/chats/${chatPath(args['chat_id'])}`, {
            $expand: 'members,lastMessagePreview',
          })
        : client.get('me/chats', {
            $expand: 'members,lastMessagePreview',
            $orderby: 'lastMessagePreview/createdDateTime desc',
            $top: typeof args['top'] === 'number' ? args['top'] : 20,
          }),
    summarize: summarizeChats,
  },
  {
    name: 'teams_list_chat_messages',
    system: 'teams',
    risk: 'READ',
    flag: 'teamsRead',
    description: 'Đọc các tin gần nhất của một chat Teams (người gửi, thời điểm, nội dung text).',
    params: {
      chat_id: CHAT_ID,
      top: int('Số tin tối đa (mặc định 20)', { min: 1, max: 50 }),
    },
    run: (client, args) =>
      client.get(`me/chats/${chatPath(args['chat_id'])}/messages`, {
        $top: typeof args['top'] === 'number' ? args['top'] : 20,
        $orderby: 'createdDateTime desc',
      }),
    summarize: summarizeChatMessages,
  },
  {
    name: 'outlook_send_mail',
    system: 'outlook',
    risk: 'WRITE_HIGH',
    flag: 'outlookSend',
    description:
      'Gửi một mail MỚI từ hộp thư của tôi (text thuần, không đính kèm). Người dùng xem trước và xác nhận trước khi gửi.',
    params: {
      to: EMAILS('Địa chỉ người nhận', true),
      cc: EMAILS('Địa chỉ CC', false),
      bcc: EMAILS('Địa chỉ BCC', false),
      subject: req(str('Tiêu đề', { max: 255 })),
      body: req(str('Nội dung (text thuần)', { max: MAX_MAIL_INPUT })),
    },
    run: (client, args) =>
      client.post('me/sendMail', {
        message: {
          subject: String(args['subject']),
          body: { contentType: 'Text', content: String(args['body']) },
          toRecipients: recipients(args['to']),
          ccRecipients: recipients(args['cc']),
          bccRecipients: recipients(args['bcc']),
        },
        saveToSentItems: true,
      }),
    summarize: () => ({ forModel: 'Đã gửi mail.', forUser: 'Đã gửi mail' }),
    buildPreview: (input, ctx) =>
      Promise.resolve(previewSendMail(input as Record<string, unknown>, ctx)),
    lookupResult: (input, ctx) =>
      lookupSent(String((input as Record<string, unknown>)['subject'] ?? ''), ctx),
  },
  {
    name: 'outlook_reply_message',
    system: 'outlook',
    risk: 'WRITE_HIGH',
    flag: 'outlookSend',
    description:
      'Trả lời một mail Outlook (text thuần). reply_all = true để trả lời tất cả. Người dùng xem trước và xác nhận trước khi gửi.',
    params: {
      message_id: MESSAGE_ID,
      body: req(str('Nội dung trả lời (text thuần)', { max: MAX_MAIL_INPUT })),
      reply_all: bool('Trả lời tất cả (mặc định chỉ người gửi)'),
    },
    run: (client, args) =>
      client.post(
        `me/messages/${messagePath(args['message_id'])}/${args['reply_all'] === true ? 'replyAll' : 'reply'}`,
        { comment: String(args['body']) },
      ),
    summarize: () => ({ forModel: 'Đã gửi trả lời.', forUser: 'Đã gửi trả lời' }),
    buildPreview: (input, ctx) => previewReply(input as Record<string, unknown>, ctx),
    lookupResult: (input, ctx) => lookupReply(input as Record<string, unknown>, ctx),
  },
  {
    name: 'teams_send_chat_message',
    system: 'teams',
    risk: 'WRITE_HIGH',
    flag: 'teamsSend',
    description:
      'Gửi một tin nhắn text thuần vào một chat Teams đã có (không gửi vào channel, không mention). Người dùng xem trước và xác nhận trước khi gửi.',
    params: {
      chat_id: CHAT_ID,
      content: req(str('Nội dung tin nhắn (text thuần)', { max: MAX_CHAT_INPUT })),
      // Nexa tự điền ở prepareWrite; giá trị model gửi bị ghi đè.
      expected_member_ids: {
        type: 'array',
        description: 'Nexa tự điền — để trống',
        items: { type: 'string' },
        itemSchema: z.string().max(100),
        maxItems: 250,
      },
      chat_title: str('Nexa tự điền — để trống', { max: 300 }),
      member_names: {
        type: 'array',
        description: 'Nexa tự điền — để trống',
        items: { type: 'string' },
        itemSchema: z.string().max(200),
        maxItems: 250,
      },
    },
    prepareWrite: (input, ctx) => prepareChatMessage(input as Record<string, unknown>, ctx),
    run: async (client, args) => {
      // Payload được duyệt chốt danh sách thành viên; ai đó vào/ra chat trong lúc chờ xác nhận thì
      // người nhận đã khác thứ người dùng đồng ý (spec Teams).
      const expected = (
        Array.isArray(args['expected_member_ids']) ? args['expected_member_ids'] : []
      )
        .map(String)
        .sort()
      const actual = await currentMemberIds(client, args['chat_id'])
      if (expected.join('|') !== actual.join('|')) {
        throw new NexaError(ERROR_CODES.TEAMS_CHAT_MEMBERS_CHANGED, {
          safeDetail: `expected ${String(expected.length)} members, found ${String(actual.length)}`,
        })
      }
      return client.post(`chats/${chatPath(args['chat_id'])}/messages`, {
        body: { contentType: 'text', content: String(args['content']) },
      })
    },
    summarize: () => ({ forModel: 'Đã gửi tin nhắn.', forUser: 'Đã gửi tin nhắn Teams' }),
    buildPreview: (input, ctx) =>
      Promise.resolve(previewChatMessage(input as Record<string, unknown>, ctx)),
    lookupResult: (input, ctx) => lookupChatMessage(input as Record<string, unknown>, ctx),
  },
]

export function buildGraphTools(): ToolDefinition[] {
  return SPECS.map((spec) => ({
    name: spec.name,
    mcpToolName: spec.name,
    targetSystem: spec.system,
    riskLevel: spec.risk,
    description: spec.description,
    inputSchema: paramsSchema(spec.params),
    jsonSchema: paramsJsonSchema(spec.params),
    requiredFeature: spec.flag,
    summarizeResult: spec.summarize,
    ...(spec.prepareWrite !== undefined ? { prepareWrite: spec.prepareWrite } : {}),
    ...(spec.buildPreview !== undefined ? { buildPreview: spec.buildPreview } : {}),
    ...(spec.lookupResult !== undefined ? { lookupResult: spec.lookupResult } : {}),
  }))
}

export function createGraphExecutor(client: GraphClient): DirectToolExecutor {
  return async (definition, args) => {
    const spec = SPECS.find((s) => s.name === definition.name)
    if (spec === undefined) {
      throw new NexaError(ERROR_CODES.TOOL_NOT_ALLOWED, {
        safeDetail: `"${definition.name}" is not a Microsoft 365 tool`,
      })
    }
    return JSON.stringify(await spec.run(client, args))
  }
}

// ── Preview ──────────────────────────────────────────────────────────────

function basePreview(
  ctx: PreviewContext,
  toolName: string,
  system: McpTargetSystem,
): Pick<
  ToolPreview,
  'toolName' | 'targetSystem' | 'targetSystemUrl' | 'actingAccount' | 'riskLevel'
> {
  return {
    toolName,
    targetSystem: system,
    targetSystemUrl: ctx.targetSystemUrl,
    actingAccount: ctx.actingAccount,
    riskLevel: 'WRITE_HIGH',
  }
}

function domainOf(address: string): string {
  const at = address.lastIndexOf('@')
  return at < 0 ? '' : address.slice(at + 1).toLowerCase()
}

/**
 * Đánh dấu người nhận ngoài tổ chức (spec Outlook). "Tổ chức" = domain của tài khoản đang gửi; có
 * thể sai với tổ chức nhiều domain — khi đó nhãn chỉ dư, không bao giờ thiếu.
 */
export function labelRecipients(list: unknown, actingAccount: string): string {
  const own = domainOf(actingAccount)
  const items = (Array.isArray(list) ? list : []).map(String)
  if (items.length === 0) return '(không có)'
  return items
    .map((address) =>
      own !== '' && domainOf(address) !== own ? `${address} ⚠ ngoài tổ chức` : address,
    )
    .join(', ')
}

function hasExternal(lists: unknown[], actingAccount: string): boolean {
  const own = domainOf(actingAccount)
  return (
    own !== '' &&
    lists.some((l) => (Array.isArray(l) ? l : []).some((a) => domainOf(String(a)) !== own))
  )
}

function previewSendMail(input: Record<string, unknown>, ctx: PreviewContext): ToolPreview {
  const external = hasExternal([input['to'], input['cc'], input['bcc']], ctx.actingAccount)
  const body = String(input['body'] ?? '')
  return {
    ...basePreview(ctx, 'outlook_send_mail', 'outlook'),
    action: `Gửi mail "${String(input['subject'] ?? '')}"`,
    payloadFields: [
      { label: 'Người gửi', value: ctx.actingAccount },
      { label: 'To', value: labelRecipients(input['to'], ctx.actingAccount) },
      { label: 'Cc', value: labelRecipients(input['cc'], ctx.actingAccount) },
      { label: 'Bcc', value: labelRecipients(input['bcc'], ctx.actingAccount) },
      { label: 'Tiêu đề', value: String(input['subject'] ?? '') },
      // Toàn văn (D6): người dùng là người duyệt cuối của nội dung model soạn.
      { label: 'Nội dung', value: body },
    ],
    changes: [],
    impactWarning:
      (external ? 'Có người nhận NGOÀI tổ chức. ' : '') +
      'Mail đến tay người nhận ngay và không thu hồi được.',
    reversible: false,
  }
}

async function previewReply(
  input: Record<string, unknown>,
  ctx: PreviewContext,
): Promise<ToolPreview> {
  const replyAll = input['reply_all'] === true
  let original: Record<string, unknown> | null = null
  try {
    const raw = await ctx.readTool('outlook_get_message', { message_id: input['message_id'] })
    original = compactMessage(parseJsonish(raw) ?? {}, true)
  } catch {
    original = null
  }
  const from = original === null ? null : String(original['from'] ?? '')
  const recipientsText =
    original === null
      ? 'Không đọc được mail gốc — người nhận do Outlook quyết định theo mail gốc.'
      : replyAll
        ? [from, ...(original['to'] as string[]), ...(original['cc'] as string[])]
            .filter(
              (r) =>
                r !== null &&
                r !== '' &&
                !String(r).toLowerCase().includes(ctx.actingAccount.toLowerCase()),
            )
            .join(', ')
        : (from ?? '')
  return {
    ...basePreview(ctx, 'outlook_reply_message', 'outlook'),
    action: `${replyAll ? 'Trả lời tất cả' : 'Trả lời'} mail "${String(original?.['subject'] ?? input['message_id'])}"`,
    payloadFields: [
      { label: 'Người gửi', value: ctx.actingAccount },
      { label: 'Mail gốc từ', value: from ?? '(không đọc được)' },
      { label: 'Người nhận', value: recipientsText },
      { label: 'Nội dung', value: String(input['body'] ?? '') },
    ],
    changes: [],
    impactWarning: 'Trả lời đến tay người nhận ngay và không thu hồi được.',
    reversible: false,
  }
}

async function prepareChatMessage(
  input: Record<string, unknown>,
  ctx: PreviewContext,
): Promise<Record<string, unknown>> {
  const raw = await ctx.readTool('teams_list_chats', { chat_id: input['chat_id'] })
  const record = parseJsonish(raw) ?? {}
  if (record['id'] === undefined || !isPersonalChat(record)) {
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
      safeDetail: 'chat not found or not a 1:1/group chat',
    })
  }
  const chat = compactChat(record)
  return {
    chat_id: input['chat_id'],
    content: input['content'],
    expected_member_ids: memberIds(record),
    chat_title: String(chat['title'] ?? ''),
    member_names: memberNames(record),
  }
}

function previewChatMessage(input: Record<string, unknown>, ctx: PreviewContext): ToolPreview {
  const members = (Array.isArray(input['member_names']) ? input['member_names'] : []).map(String)
  return {
    ...basePreview(ctx, 'teams_send_chat_message', 'teams'),
    action: `Gửi tin Teams vào "${String(input['chat_title'] ?? '')}"`,
    payloadFields: [
      { label: 'Người gửi', value: ctx.actingAccount },
      { label: 'Chat', value: String(input['chat_title'] ?? '') },
      truncateField(`Thành viên (${String(members.length)})`, members.join(', ')),
      { label: 'Nội dung', value: String(input['content'] ?? '') },
    ],
    changes: [],
    impactWarning:
      'Mọi thành viên thấy tin ngay. Nếu thành viên chat đổi trước khi gửi, Nexa sẽ dừng và yêu cầu xem lại.',
    reversible: false,
  }
}

// ── Tra cứu khi kết quả `uncertain` ──────────────────────────────────────

const LOOKBACK_MS = 5 * 60_000

function sinceIso(startedAt: string): string {
  return new Date(new Date(startedAt).getTime() - LOOKBACK_MS).toISOString()
}

async function lookupSent(subject: string, ctx: LookupContext): Promise<UncertainLookupResult> {
  try {
    const raw = await ctx.readTool('outlook_search_messages', {
      folder: 'sentitems',
      received_after: sinceIso(ctx.startedAt),
      top: 25,
    })
    const wanted = subject.trim().toLowerCase()
    const matches = valuesOf(raw)
      .map((m) => asRecord(m) ?? {})
      .filter(
        (m) =>
          String(m['subject'] ?? '')
            .trim()
            .toLowerCase() === wanted,
      )
      .map((m) => ({
        key: `mail ${String(m['id'] ?? '').slice(-12)}`,
        url: '',
        summary: `Đã có trong Sent Items: ${String(m['subject'] ?? '')}`,
      }))
    return { matches, inconclusive: false }
  } catch {
    return { matches: [], inconclusive: true }
  }
}

async function lookupReply(
  input: Record<string, unknown>,
  ctx: LookupContext,
): Promise<UncertainLookupResult> {
  try {
    const raw = await ctx.readTool('outlook_get_message', { message_id: input['message_id'] })
    const subject = String(parseJsonish(raw)?.['subject'] ?? '')
    if (subject === '') return { matches: [], inconclusive: true }
    const sent = await lookupSent(`RE: ${subject}`, ctx)
    if (sent.inconclusive || sent.matches.length > 0) return sent
    // Một số client/ngôn ngữ dùng tiền tố khác ("TR:", "AW:") — không khớp được thì báo chưa chắc.
    return { matches: [], inconclusive: true }
  } catch {
    return { matches: [], inconclusive: true }
  }
}

async function lookupChatMessage(
  input: Record<string, unknown>,
  ctx: LookupContext,
): Promise<UncertainLookupResult> {
  try {
    const raw = await ctx.readTool('teams_list_chat_messages', {
      chat_id: input['chat_id'],
      top: 20,
    })
    const since = new Date(sinceIso(ctx.startedAt)).getTime()
    const wanted = String(input['content'] ?? '').trim()
    const matches = valuesOf(raw)
      .map(compactChatMessage)
      .filter((m): m is Record<string, unknown> => m !== null)
      .filter(
        (m) =>
          new Date(String(m['sent'])).getTime() >= since && String(m['text']).trim() === wanted,
      )
      .map((m) => ({
        key: `tin ${String(m['id'] ?? '')}`,
        url: '',
        summary: 'Tin nhắn đã có trong chat',
      }))
    return { matches, inconclusive: false }
  } catch {
    return { matches: [], inconclusive: true }
  }
}
