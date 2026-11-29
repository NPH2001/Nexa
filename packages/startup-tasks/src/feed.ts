import { XMLParser, XMLValidator } from 'fast-xml-parser'

/**
 * Parse feed RSS 2.0, RSS 1.0 (RDF) và Atom thành danh sách bài (openspec `add-startup-tasks`).
 *
 * Nội dung feed là dữ liệu KHÔNG tin cậy từ internet. Hàm này chỉ trích chữ thuần: không giữ
 * HTML, không đi theo link, không xử lý entity DOCTYPE (`processEntities: false` — entity tự định
 * nghĩa là đường "billion laughs"); năm entity chuẩn và tham chiếu số được giải mã thủ công.
 */

export interface FeedEntry {
  readonly title: string
  readonly link: string
  /** `null` khi feed không có ngày hoặc ngày không parse được — bài đó sẽ bị bỏ khi chọn. */
  readonly publishedAt: Date | null
  /** Chữ thuần, đã bỏ HTML và cắt ngắn. */
  readonly description: string
}

export class FeedParseError extends Error {
  constructor(detail: string) {
    super(`invalid feed: ${detail}`)
    this.name = 'FeedParseError'
  }
}

export const MAX_TITLE_CHARS = 300
export const MAX_DESCRIPTION_CHARS = 300

const ARRAY_TAGS = new Set(['item', 'entry', 'link'])

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
  isArray: (tagName) => ARRAY_TAGS.has(tagName),
})

type XmlNode = Record<string, unknown>

export function parseFeed(xml: string): FeedEntry[] {
  if (XMLValidator.validate(xml) !== true) throw new FeedParseError('malformed xml')
  const doc = parser.parse(xml) as XmlNode

  const rss = asNode(doc['rss'])
  if (rss !== null) return rssItems(asNode(rss['channel'])?.['item'])
  const rdf = asNode(doc['RDF'])
  if (rdf !== null) return rssItems(rdf['item'])
  const feed = asNode(doc['feed'])
  if (feed !== null) return atomEntries(feed['entry'])
  throw new FeedParseError('not rss or atom')
}

function rssItems(items: unknown): FeedEntry[] {
  return asArray(items).flatMap((raw) => {
    const item = asNode(raw)
    if (item === null) return []
    const link = firstHttpUrl([...asArray(item['link']).map(text), rssGuidLink(item['guid'])])
    return toEntry({
      title: item['title'],
      link,
      date: item['pubDate'] ?? item['date'],
      description: item['description'] ?? item['encoded'],
    })
  })
}

function atomEntries(entries: unknown): FeedEntry[] {
  return asArray(entries).flatMap((raw) => {
    const entry = asNode(raw)
    if (entry === null) return []
    const links = asArray(entry['link']).map(asNode)
    const alternate = links.find((l) => {
      const rel = l?.['@_rel']
      return rel === undefined || rel === 'alternate'
    })
    return toEntry({
      title: entry['title'],
      link: firstHttpUrl([str(alternate?.['@_href'])]),
      date: entry['published'] ?? entry['updated'],
      description: entry['summary'] ?? entry['content'],
    })
  })
}

function toEntry(raw: {
  title: unknown
  link: string | null
  date: unknown
  description: unknown
}): FeedEntry[] {
  const title = cleanText(text(raw.title), MAX_TITLE_CHARS)
  if (title === '' || raw.link === null) return []
  return [
    {
      title,
      link: raw.link,
      publishedAt: parseDate(text(raw.date)),
      description: cleanText(text(raw.description), MAX_DESCRIPTION_CHARS),
    },
  ]
}

/** `<guid>` là permalink trừ khi feed nói `isPermaLink="false"`. */
function rssGuidLink(guid: unknown): string {
  const node = asNode(guid)
  if (node !== null && node['@_isPermaLink'] === 'false') return ''
  return text(guid)
}

function firstHttpUrl(candidates: readonly string[]): string | null {
  for (const candidate of candidates) {
    const value = decodeEntities(candidate.trim())
    try {
      const url = new URL(value)
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.toString()
    } catch {
      // Link tương đối hoặc rác: thử ứng viên tiếp theo.
    }
  }
  return null
}

function parseDate(value: string): Date | null {
  if (value === '') return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : new Date(ms)
}

/** Giải mã → bỏ thẻ → giải mã lần nữa: mô tả RSS thường là HTML đã escape một lớp. */
export function cleanText(value: string, max: number): string {
  const plain = decodeEntities(stripTags(decodeEntities(value)))
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length <= max ? plain : `${plain.slice(0, max - 1).trimEnd()}…`
}

function stripTags(value: string): string {
  return value.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, ref: string) => {
    if (ref.startsWith('#')) {
      const code =
        ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match
    }
    return NAMED_ENTITIES[ref.toLowerCase()] ?? match
  })
}

function asNode(value: unknown): XmlNode | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as XmlNode)
    : null
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Nút có thuộc tính (`<title type="html">`) bị parser đổi thành object có `#text`. */
function text(value: unknown): string {
  if (typeof value === 'string') return value
  const node = asNode(value)
  return node === null ? '' : str(node['#text'])
}
