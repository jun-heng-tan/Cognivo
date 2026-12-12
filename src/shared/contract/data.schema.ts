import { z } from 'zod'
import { MAX_RETENTION_DAYS } from '../data'

/** null is Forever. */
export const retentionDaysSchema = z.number().int().min(1).max(MAX_RETENTION_DAYS).nullable()

/** `days` must be present (null is allowed). `confirm` is checked by the handler: it only matters for a shorter period. */
export const retentionRequestSchema = z.object({
  days: retentionDaysSchema,
  confirm: z.unknown().optional()
})
