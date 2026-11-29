import type { FeedEntry } from './feed.js'

/**
 * Chọn bài cho một lượt chạy (openspec `add-startup-tasks`).
 *
 * Đây là chỗ DUY NHẤT quyết định bài nào vào kết quả. Model chỉ nhận danh sách này để tóm tắt,
 * nên cùng feed + cùng thời điểm luôn ra cùng danh sách, cùng thứ tự.
 */

export const MAX_ENTRIES = 40

const MS_PER_MINUTE = 60_000
const MS_PER_DAY = 86_400_000

export interface SelectedEntry {
  readonly title: string
  readonly link: string
  /** Hostname của link bài. */
  readonly source: string
  readonly publishedAt: string
  readonly description: string
}

export interface Selection {
  /** Ngày địa phương của dữ liệu (hôm qua), `YYYY-MM-DD`. */
  readonly dataDate: string
  readonly entries: readonly SelectedEntry[]
  readonly truncatedCount: number
}

export interface SelectOptions {
  readonly now: Date
  /** Lệch giờ địa phương so với UTC, phút (Việt Nam là +420). Tiêm vào để test xác định. */
  readonly timeZoneOffsetMinutes: number
  readonly cap?: number
}

export function localDayIndex(ms: number, offsetMinutes: number): number {
  return Math.floor((ms + offsetMinutes * MS_PER_MINUTE) / MS_PER_DAY)
}

export function localDateKey(ms: number, offsetMinutes: number): string {
  return new Date(ms + offsetMinutes * MS_PER_MINUTE).toISOString().slice(0, 10)
}

export function selectEntries(entries: readonly FeedEntry[], opts: SelectOptions): Selection {
  const offset = opts.timeZoneOffsetMinutes
  const nowMs = opts.now.getTime()
  const yesterday = localDayIndex(nowMs, offset) - 1
  const cap = Math.max(1, opts.cap ?? MAX_ENTRIES)

  const inWindow = entries
    .filter(
      (e): e is FeedEntry & { publishedAt: Date } =>
        e.publishedAt !== null && localDayIndex(e.publishedAt.getTime(), offset) === yesterday,
    )
    .sort(
      (a, b) => b.publishedAt.getTime() - a.publishedAt.getTime() || a.link.localeCompare(b.link),
    )

  const seen = new Set<string>()
  const unique = inWindow.filter((e) => {
    const key = normalizeLink(e.link)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  const kept = unique.slice(0, cap)
  return {
    dataDate: localDateKey(nowMs - MS_PER_DAY, offset),
    entries: kept.map((e) => ({
      title: e.title,
      link: e.link,
      source: new URL(e.link).hostname.replace(/^www\./, ''),
      publishedAt: e.publishedAt.toISOString(),
      description: e.description,
    })),
    truncatedCount: unique.length - kept.length,
  }
}

/** Khoá khử trùng: bỏ fragment, tham số `utm_*`, `/` cuối và `www.`; hạ hostname. */
export function normalizeLink(link: string): string {
  const url = new URL(link)
  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith('utm_')) url.searchParams.delete(key)
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const path = url.pathname.replace(/\/+$/, '')
  return `${host}${path}${url.search}`
}
