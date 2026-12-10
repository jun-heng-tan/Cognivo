import { isCode, type LogFields } from '../../shared/log-types'
import type { ScopedLogger } from '../logging/logger'

export const LOG_WRITE_MAX_FIELDS = 8
const LEVELS = ['error', 'warn', 'info'] as const

/**
 * Validates an untrusted renderer log request and writes it under area 'renderer'.
 * Returns false when the whole request is rejected (bad level/event, too many fields).
 * Individual invalid fields (free text, long strings, non-finite numbers, other types) are dropped.
 */
export function handleLogWrite(input: unknown, log: ScopedLogger): boolean {
  if (typeof input !== 'object' || input === null) return false
  const { level, event, fields } = input as Record<string, unknown>
  if (typeof level !== 'string' || !(LEVELS as readonly string[]).includes(level)) return false
  if (!isCode(event)) return false
  const clean: LogFields = {}
  if (fields !== undefined) {
    if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) return false
    const entries = Object.entries(fields)
    if (entries.length > LOG_WRITE_MAX_FIELDS) return false
    for (const [k, v] of entries) {
      if (!isCode(k)) continue
      if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) clean[k] = v
      else if (isCode(v)) clean[k] = v as LogFields[string]
    }
  }
  log[level as (typeof LEVELS)[number]](event, clean)
  return true
}
