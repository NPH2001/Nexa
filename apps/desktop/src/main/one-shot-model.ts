import { ERROR_CODES, NexaError, isExternalProvider, type LlmProvider } from '@nexa/shared-types'

/**
 * Dữ liệu một job gọi model một lần (không stream, không tool) sẽ gửi đi (phản biện trục 4, K1).
 *
 * Bắt buộc khai báo, không có mặc định: trước đây mỗi job tự nhớ chặn provider ngoài, và hai job BA
 * quên (F3). Job mới không chọn phạm vi thì không biên dịch được.
 *
 * - `internal_only`: tài liệu, tri thức BA, cam kết, ticket — chỉ tới model nội bộ (LiteLLM).
 * - `public`: dữ liệu không thuộc tổ chức; được tới provider ngoài.
 */
export type OneShotDataScope = 'internal_only' | 'public'

export interface OneShotModelDeps<L> {
  readonly resolveModel: () => { readonly modelId: string; readonly provider: LlmProvider }
  readonly buildLlmClient: (provider: LlmProvider, timeoutMs: number) => L
}

/**
 * Chọn model mặc định và dựng client cho một job. Chặn TRƯỚC khi dựng client: provider ngoài
 * không nhận được dù chỉ một request.
 */
export function openOneShotModel<L>(
  deps: OneShotModelDeps<L>,
  dataScope: OneShotDataScope,
  timeoutMs: number,
): { readonly modelId: string; readonly llm: L } {
  const config = deps.resolveModel()
  if (dataScope === 'internal_only' && isExternalProvider(config.provider)) {
    throw new NexaError(ERROR_CODES.EXTERNAL_MODEL_NOT_ALLOWED_FOR_DOCUMENTS, {
      safeDetail: 'one-shot job with internal-only data requires an internal model',
    })
  }
  return { modelId: config.modelId, llm: deps.buildLlmClient(config.provider, timeoutMs) }
}

/**
 * Gỡ hàng rào ```json mà model hay thêm dù đã được dặn.
 *
 * Đây là dọn dẹp định dạng, KHÔNG phải sửa nội dung: nếu bên trong không phải JSON hợp lệ hay
 * không khớp schema thì vẫn bị từ chối như thường.
 */
export function stripJsonFence(raw: string): string {
  const trimmed = raw.trim()
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/.exec(trimmed)
  return fenced?.[1]?.trim() ?? trimmed
}
