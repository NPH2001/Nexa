import { ERROR_CODES, NexaError, type ToolDefinition } from '@nexa/shared-types'

/**
 * Cổng validate tham số tool, dùng chung cho mọi tool source viết tay (MCP lẫn REST).
 *
 * Chỉ giữ TÊN trường sai trong lỗi, không giữ giá trị (§11.3): giá trị do model sinh ra có thể chứa
 * nội dung người dùng.
 */
export function validateToolInput(
  definition: ToolDefinition,
  rawArgs: unknown,
): Record<string, unknown> {
  const parsed = definition.inputSchema.safeParse(rawArgs)
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ')
    throw new NexaError(ERROR_CODES.VALIDATION_FAILED, {
      safeDetail: `invalid arguments for ${definition.name}: ${fields}`,
    })
  }
  return parsed.data as Record<string, unknown>
}
