import { describe, expect, it } from 'vitest'
import type { FeedEntry } from './feed.js'
import { normalizeLink, selectEntries } from './select.js'

/** Giờ Việt Nam: UTC+7. "Hôm nay" là 2026-11-29 theo giờ máy. */
const VN = 420
const NOW = new Date('2026-11-29T01:30:00Z') // 08:30 ngày 29 giờ VN

function entry(link: string, at: string | null, title = link): FeedEntry {
  return { title, link, publishedAt: at === null ? null : new Date(at), description: '' }
}

describe('selectEntries', () => {
  it('chỉ giữ bài trong ngày hôm qua theo giờ máy', () => {
    const result = selectEntries(
      [
        entry('https://a.example/1', '2026-11-28T16:50:00Z'), // 23:50 ngày 28 VN
        entry('https://a.example/2', '2026-11-28T17:10:00Z'), // 00:10 ngày 29 VN
        entry('https://a.example/3', '2026-11-27T17:05:00Z'), // 00:05 ngày 28 VN
        entry('https://a.example/4', '2026-11-27T16:55:00Z'), // 23:55 ngày 27 VN
      ],
      { now: NOW, timeZoneOffsetMinutes: VN },
    )
    expect(result.dataDate).toBe('2026-11-28')
    expect(result.entries.map((e) => e.link)).toEqual([
      'https://a.example/1',
      'https://a.example/3',
    ])
  })

  it('cùng mốc UTC nhưng múi giờ khác thì ngày khác', () => {
    const items = [entry('https://a.example/1', '2026-11-28T16:50:00Z')]
    expect(selectEntries(items, { now: NOW, timeZoneOffsetMinutes: VN }).entries).toHaveLength(1)
    // Ở UTC, NOW là 01:30 ngày 29 và bài vẫn thuộc ngày 28.
    expect(selectEntries(items, { now: NOW, timeZoneOffsetMinutes: 0 }).entries).toHaveLength(1)
    // Ở UTC+9, bài rơi vào 01:50 ngày 29 — tức hôm nay.
    expect(selectEntries(items, { now: NOW, timeZoneOffsetMinutes: 540 }).entries).toHaveLength(0)
  })

  it('bỏ bài không có ngày', () => {
    const result = selectEntries([entry('https://a.example/1', null)], {
      now: NOW,
      timeZoneOffsetMinutes: VN,
    })
    expect(result.entries).toEqual([])
  })

  it('khử trùng theo link chuẩn hoá, giữ bài mới hơn', () => {
    const result = selectEntries(
      [
        entry('https://www.a.example/post/?utm_source=x#top', '2026-11-28T03:00:00Z', 'cũ'),
        entry('https://a.example/post', '2026-11-28T05:00:00Z', 'mới'),
      ],
      { now: NOW, timeZoneOffsetMinutes: VN },
    )
    expect(result.entries.map((e) => e.title)).toEqual(['mới'])
  })

  it('sắp mới nhất trước, cắt theo trần và đếm phần bị cắt', () => {
    const items = Array.from({ length: 70 }, (_, i) =>
      entry(`https://a.example/${String(i)}`, new Date(Date.UTC(2026, 10, 28, 0, i)).toISOString()),
    )
    const result = selectEntries(items, { now: NOW, timeZoneOffsetMinutes: VN })
    expect(result.entries).toHaveLength(40)
    expect(result.truncatedCount).toBe(30)
    expect(result.entries[0]?.link).toBe('https://a.example/69')
  })

  it('cho cùng kết quả với cùng đầu vào', () => {
    const items = [
      entry('https://b.example/1', '2026-11-28T03:00:00Z'),
      entry('https://a.example/1', '2026-11-28T03:00:00Z'),
    ]
    const a = selectEntries(items, { now: NOW, timeZoneOffsetMinutes: VN })
    const b = selectEntries([...items].reverse(), { now: NOW, timeZoneOffsetMinutes: VN })
    expect(a).toEqual(b)
    expect(a.entries[0]?.source).toBe('a.example')
  })
})

describe('normalizeLink', () => {
  it('giữ tham số không phải utm', () => {
    expect(normalizeLink('https://A.example/p?id=2&utm_medium=rss')).toBe('a.example/p?id=2')
  })
})
