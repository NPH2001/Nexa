import { describe, expect, it } from 'vitest'
import { parseWikiReference } from './learning-wiki.js'

const hosts = {
  confluence: 'https://wiki.example.vn',
  xwiki: 'https://xwiki.example.vn/xwiki/rest/mcp',
}

describe('parseWikiReference', () => {
  it('URL Confluence dạng /pages/<id>', () => {
    const result = parseWikiReference(
      'https://wiki.example.vn/spaces/OPS/pages/12345/Quy+trinh',
      hosts,
    )
    expect(result).toMatchObject({
      ok: true,
      call: { tool: 'confluence_get_page', args: { page_id: '12345' } },
    })
  })

  it('URL Confluence dạng viewpage.action?pageId=', () => {
    const result = parseWikiReference(
      'https://wiki.example.vn/pages/viewpage.action?pageId=987',
      hosts,
    )
    expect(result).toMatchObject({ ok: true, call: { args: { page_id: '987' } } })
  })

  it('id trang thuần số khi có kết nối Confluence', () => {
    expect(parseWikiReference('42', hosts)).toMatchObject({
      ok: true,
      call: { args: { page_id: '42' } },
    })
    expect(parseWikiReference('42', { ...hosts, confluence: null })).toEqual({
      ok: false,
      reason: 'wiki_host_not_configured',
    })
  })

  it('URL XWiki thành tham chiếu tài liệu, escape dấu chấm', () => {
    expect(
      parseWikiReference(
        'https://xwiki.example.vn/xwiki/bin/view/Sales/Quy%20tr%C3%ACnh/v1.2',
        hosts,
      ),
    ).toMatchObject({
      ok: true,
      call: { tool: 'xwiki_get_document', args: { reference: 'Sales.Quy trình.v1\\.2' } },
    })
    expect(
      parseWikiReference('https://xwiki.example.vn/xwiki/bin/view/Sales/', hosts),
    ).toMatchObject({
      ok: true,
      call: { args: { reference: 'Sales.WebHome' } },
    })
  })

  it('host lạ bị từ chối', () => {
    expect(parseWikiReference('https://evil.example.com/pages/1', hosts)).toEqual({
      ok: false,
      reason: 'wiki_host_not_configured',
    })
  })

  it('chuỗi không phải URL hay scheme lạ bị từ chối', () => {
    expect(parseWikiReference('trang quy trình', hosts).ok).toBe(false)
    expect(parseWikiReference('file:///etc/passwd', hosts).ok).toBe(false)
    expect(parseWikiReference('https://wiki.example.vn/display/OPS/Home', hosts)).toEqual({
      ok: false,
      reason: 'wiki_unrecognized',
    })
  })
})
