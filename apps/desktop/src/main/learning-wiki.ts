/**
 * Tách tham số tool đọc wiki từ thứ người dùng dán (openspec `add-learning-space`, D5).
 *
 * Main dựng tham số, không phải model hay renderer: kết quả luôn là ĐÚNG MỘT tool đọc với tham số
 * cố định. Host phải khớp kết nối đã cấu hình — không có request nào tới host lạ.
 */

export interface WikiHosts {
  /** `baseUrl` của kết nối Confluence, hoặc `null` khi chưa cấu hình. */
  readonly confluence: string | null
  /** `baseUrl` của kết nối XWiki (endpoint MCP; chỉ so host), hoặc `null`. */
  readonly xwiki: string | null
}

export type WikiReadCall =
  | { readonly tool: 'confluence_get_page'; readonly args: { readonly page_id: string } }
  | {
      readonly tool: 'xwiki_get_document'
      readonly args: {
        readonly reference: string
        readonly rendered: true
        readonly format: 'plain'
      }
    }

export type WikiParseResult =
  | { readonly ok: true; readonly call: WikiReadCall; readonly label: string }
  | { readonly ok: false; readonly reason: 'wiki_unrecognized' | 'wiki_host_not_configured' }

function hostOf(url: string | null): string | null {
  if (url === null || url === '') return null
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return null
  }
}

function confluencePageId(url: URL): string | null {
  const fromQuery = url.searchParams.get('pageId')
  if (fromQuery !== null && /^\d{1,20}$/.test(fromQuery)) return fromQuery
  return /\/pages\/(\d{1,20})(?:\/|$)/.exec(url.pathname)?.[1] ?? null
}

/** `/xwiki/bin/view/Space/Sub/Page` ⇒ `Space.Sub.Page`; thư mục cuối `/` ⇒ `.WebHome`. */
function xwikiReference(url: URL): string | null {
  const match = /\/bin\/view\/(.+)$/.exec(url.pathname)
  if (match?.[1] === undefined) return null
  const raw = match[1].split('/')
  if (raw[raw.length - 1] === '') raw[raw.length - 1] = 'WebHome'
  const segments = raw.map((segment) => decodeURIComponent(segment).replace(/([.\\])/g, '\\$1'))
  if (segments.some((segment) => segment === '')) return null
  return segments.join('.')
}

export function parseWikiReference(input: string, hosts: WikiHosts): WikiParseResult {
  const text = input.trim()
  if (/^\d{1,20}$/.test(text)) {
    if (hostOf(hosts.confluence) === null) return { ok: false, reason: 'wiki_host_not_configured' }
    return {
      ok: true,
      call: { tool: 'confluence_get_page', args: { page_id: text } },
      label: `Confluence ${text}`,
    }
  }

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, reason: 'wiki_unrecognized' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'wiki_unrecognized' }
  }

  const host = url.host.toLowerCase()
  if (host === hostOf(hosts.confluence)) {
    const pageId = confluencePageId(url)
    if (pageId === null) return { ok: false, reason: 'wiki_unrecognized' }
    return {
      ok: true,
      call: { tool: 'confluence_get_page', args: { page_id: pageId } },
      label: `Confluence ${pageId}`,
    }
  }
  if (host === hostOf(hosts.xwiki)) {
    const reference = xwikiReference(url)
    if (reference === null) return { ok: false, reason: 'wiki_unrecognized' }
    return {
      ok: true,
      call: {
        tool: 'xwiki_get_document',
        args: { reference, rendered: true, format: 'plain' },
      },
      label: `XWiki ${reference}`,
    }
  }
  return { ok: false, reason: 'wiki_host_not_configured' }
}
