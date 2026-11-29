import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Nơi Codex giữ token OAuth ChatGPT. Mọi thứ khác trong `CODEX_HOME` là dữ liệu phiên. */
export const CODEX_AUTH_FILE = 'auth.json'

/**
 * Dọn `CODEX_HOME` riêng của Nexa (phản biện trục 3, S1/S2).
 *
 * Codex ghi nguyên văn prompt vào `logs_*.sqlite` (kể cả thread `ephemeral`) cùng state, memory,
 * snapshot — đều dạng rõ, ngoài lớp mã hoá của Nexa. Nexa không cần giữ gì trong số đó giữa các
 * phiên, nên xoá hết; chỉ `auth.json` được giữ khi người dùng chưa yêu cầu xoá credential.
 *
 * Chỉ gọi khi app-server KHÔNG chạy: SQLite đang mở với WAL sẽ ghi lại file vừa xoá. Thư mục chưa
 * tồn tại là trạng thái sạch. Lỗi xoá (file bị khoá) được ném ra — nơi gọi quyết định có nuốt không.
 */
export function clearCodexData(codexHome: string, opts: { readonly keepAuth: boolean }): void {
  let entries: string[]
  try {
    entries = readdirSync(codexHome)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  for (const name of entries) {
    if (opts.keepAuth && name === CODEX_AUTH_FILE) continue
    rmSync(join(codexHome, name), { recursive: true, force: true })
  }
}
