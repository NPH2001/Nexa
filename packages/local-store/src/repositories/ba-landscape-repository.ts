import { EMPTY_LANDSCAPE, landscapeSchema, type Landscape } from '@nexa/ba-kit'
import { ERROR_CODES, NexaError } from '@nexa/shared-types'
import type { LocalStore } from '../store.js'

const CTX = {
  payload: 'ba_landscapes.payload',
} as const

/**
 * Sơ đồ kiến trúc hệ thống của một profile. Kiến trúc hệ thống ngân hàng là dữ liệu nhạy cảm nên
 * cả sơ đồ được mã hoá; cột rõ chỉ có profile và thời điểm cập nhật.
 */
export class BaLandscapeRepository {
  constructor(private readonly store: LocalStore) {}

  /** Sơ đồ rỗng khi profile chưa lưu lần nào. */
  get(profileId: string): Landscape {
    const row = this.store.handle
      .prepare('SELECT payload_ciphertext FROM ba_landscapes WHERE profile_id = ?')
      .get(profileId)
    if (row === undefined) return EMPTY_LANDSCAPE
    const raw = this.store.cipher.decrypt(CTX.payload, String(row['payload_ciphertext']))
    // File DB là dữ liệu ngoài process: kiểm lại bằng schema, không cast.
    const parsed = landscapeSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) {
      throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
        safeDetail: 'stored landscape does not match the current schema',
      })
    }
    return parsed.data
  }

  /** Ghi đè trọn sơ đồ. Nơi gọi đã validate bằng `landscapeSchema`. */
  save(profileId: string, landscape: Landscape): void {
    this.store.handle
      .prepare(
        `INSERT INTO ba_landscapes (profile_id, payload_ciphertext, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(profile_id) DO UPDATE SET
           payload_ciphertext = excluded.payload_ciphertext,
           updated_at = excluded.updated_at`,
      )
      .run(
        profileId,
        this.store.cipher.encrypt(CTX.payload, JSON.stringify(landscape)),
        this.store.nowIso(),
      )
    // Chỉ số đếm — không tên, không mô tả.
    this.store.log.info('ba-landscape-saved', {
      nodeCount: landscape.nodes.length,
      edgeCount: landscape.edges.length,
      flowCount: landscape.flows.length,
    })
  }
}
