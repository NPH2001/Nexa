/**
 * Mock feed RSS cho E2E công việc tự động (openspec `add-startup-tasks`).
 *
 *   GET /ai.xml   — một bài đăng trưa HÔM QUA theo giờ máy, một bài hôm nay (phải bị lọc bỏ)
 *   GET /broken   — 503
 *   GET /counts   — số lần mỗi đường dẫn đã được gọi, để test khẳng định "mở lại không tải lại"
 *
 * Ngày tính theo giờ máy chạy test, đúng như app tính "hôm qua".
 */
import { createServer } from 'node:http'
import { exit, stdout } from 'node:process'

const counts = {}

function rss() {
  const now = new Date()
  const yesterdayNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0)
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Mock AI</title>
<item><title>Bài AI hôm qua</title><link>https://news.example/ai-yesterday</link>
<pubDate>${yesterdayNoon.toUTCString()}</pubDate><description>Mô tả bài hôm qua</description></item>
<item><title>Bài AI hôm nay</title><link>https://news.example/ai-today</link>
<pubDate>${now.toUTCString()}</pubDate></item>
</channel></rss>`
}

const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0]
  if (path === '/counts') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(counts))
    return
  }
  counts[path] = (counts[path] ?? 0) + 1
  if (path === '/ai.xml') {
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' })
    res.end(rss())
    return
  }
  res.writeHead(503)
  res.end()
})

server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  if (address === null || typeof address === 'string') exit(1)
  stdout.write(`LISTENING ${address.port}\n`)
})
