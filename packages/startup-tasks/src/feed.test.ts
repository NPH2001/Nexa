import { describe, expect, it } from 'vitest'
import { FeedParseError, MAX_DESCRIPTION_CHARS, parseFeed } from './feed.js'

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>AI News</title>
    <link>https://news.example/</link>
    <item>
      <title>Model mới &amp; nhanh hơn</title>
      <link>https://news.example/a?utm_source=rss</link>
      <pubDate>Fri, 27 Nov 2026 16:50:00 GMT</pubDate>
      <description>&lt;p&gt;Đoạn &lt;b&gt;mở đầu&lt;/b&gt;&amp;nbsp;bài&lt;/p&gt;</description>
    </item>
    <item>
      <title><![CDATA[Bài dùng <b>CDATA</b>]]></title>
      <guid>https://news.example/b</guid>
      <dc:date>2026-11-28T01:00:00+07:00</dc:date>
      <content:encoded><![CDATA[<div>Nội dung<script>alert(1)</script> đầy đủ</div>]]></content:encoded>
    </item>
    <item>
      <title>Không có ngày</title>
      <link>https://news.example/c</link>
    </item>
    <item>
      <title>Guid không phải link</title>
      <guid isPermaLink="false">https://news.example/d</guid>
    </item>
  </channel>
</rss>`

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Lab blog</title>
  <entry>
    <title type="html">Nghiên cứu &lt;em&gt;mới&lt;/em&gt;</title>
    <link rel="self" href="https://lab.example/self/1"/>
    <link rel="alternate" href="https://lab.example/posts/1"/>
    <published>2026-11-28T09:00:00Z</published>
    <updated>2026-11-28T10:00:00Z</updated>
    <summary>Tóm tắt ngắn</summary>
  </entry>
  <entry>
    <title>Chỉ có updated</title>
    <link href="https://lab.example/posts/2"/>
    <updated>2026-11-28T11:00:00Z</updated>
  </entry>
</feed>`

describe('parseFeed — RSS', () => {
  const entries = parseFeed(RSS)

  it('lấy tiêu đề, link, ngày và mô tả chữ thuần', () => {
    expect(entries[0]).toEqual({
      title: 'Model mới & nhanh hơn',
      link: 'https://news.example/a?utm_source=rss',
      publishedAt: new Date('2026-11-27T16:50:00Z'),
      description: 'Đoạn mở đầu bài',
    })
  })

  it('dùng guid làm link, dc:date làm ngày, content:encoded làm mô tả và bỏ script', () => {
    expect(entries[1]).toEqual({
      title: 'Bài dùng CDATA',
      link: 'https://news.example/b',
      publishedAt: new Date('2026-11-27T18:00:00Z'),
      description: 'Nội dung đầy đủ',
    })
  })

  it('giữ bài không có ngày với publishedAt null, bỏ bài không có link', () => {
    expect(entries[2]?.publishedAt).toBeNull()
    expect(entries.map((e) => e.title)).not.toContain('Guid không phải link')
    expect(entries).toHaveLength(3)
  })
})

describe('parseFeed — Atom', () => {
  const entries = parseFeed(ATOM)

  it('chọn link alternate, ưu tiên published, giải mã tiêu đề HTML', () => {
    expect(entries[0]).toEqual({
      title: 'Nghiên cứu mới',
      link: 'https://lab.example/posts/1',
      publishedAt: new Date('2026-11-28T09:00:00Z'),
      description: 'Tóm tắt ngắn',
    })
  })

  it('link không có rel là alternate; thiếu published thì dùng updated', () => {
    expect(entries[1]?.link).toBe('https://lab.example/posts/2')
    expect(entries[1]?.publishedAt).toEqual(new Date('2026-11-28T11:00:00Z'))
  })
})

describe('parseFeed — dữ liệu xấu', () => {
  it('XML hỏng hoặc không phải feed thì ném FeedParseError', () => {
    expect(() => parseFeed('<rss><channel>')).toThrow(FeedParseError)
    expect(() => parseFeed('<html><body>hi</body></html>')).toThrow(FeedParseError)
    expect(() => parseFeed('không phải xml')).toThrow(FeedParseError)
  })

  it('không mở rộng entity tự định nghĩa trong DOCTYPE', () => {
    const xml = `<?xml version="1.0"?>
<!DOCTYPE rss [<!ENTITY boom "BOOMBOOMBOOM">]>
<rss><channel><item><title>&boom;</title><link>https://x.example/1</link></item></channel></rss>`
    const [entry] = parseFeed(xml)
    expect(entry?.title).not.toContain('BOOM')
  })

  it('bỏ link không phải http(s) và cắt mô tả dài', () => {
    const long = 'chữ '.repeat(200)
    const xml = `<rss><channel>
      <item><title>JS</title><link>javascript:alert(1)</link></item>
      <item><title>Dài</title><link>https://x.example/2</link><description>${long}</description></item>
    </channel></rss>`
    const entries = parseFeed(xml)
    expect(entries.map((e) => e.title)).toEqual(['Dài'])
    expect(entries[0]?.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS)
    expect(entries[0]?.description.endsWith('…')).toBe(true)
  })
})
