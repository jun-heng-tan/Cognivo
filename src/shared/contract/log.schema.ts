import { z } from 'zod'
import { isCode, type LogFields } from '../log-types'

export const LOG_WRITE_MAX_FIELDS = 8

const code = z.string().refine(isCode)

/** Keeps the fields whose key is a code and whose value is a boolean, a finite number or a code. */
function cleanFields(fields: Record<string, unknown>): LogFields {
  const clean: LogFields = {}
  for (const [k, v] of Object.entries(fields)) {
    if (!isCode(k)) continue
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) clean[k] = v
    else if (isCode(v)) clean[k] = v as LogFields[string]
  }
  return clean
}

/**
 * A renderer log request. The whole request is rejected for a bad level or event, or for too many
 * fields. Individual invalid fields (free text, long strings, non-finite numbers, other types) are
 * dropped, not rejected.
 */
export const logWriteSchema = z.object({
  level: z.enum(['error', 'warn', 'info']),
  event: code,
  fields: z
    .record(z.string(), z.unknown())
    .refine((fields) => Object.keys(fields).length <= LOG_WRITE_MAX_FIELDS)
    .transform(cleanFields)
    .optional()
})
