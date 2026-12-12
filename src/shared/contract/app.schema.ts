import { z } from 'zod'
import { PING_MAX_LENGTH } from '../app'

export const pingRequestSchema = z.object({ message: z.string().max(PING_MAX_LENGTH) })
export type PingRequest = z.output<typeof pingRequestSchema>

/** Anything but `true` means "no unsaved edits". */
export const setUnsavedSchema = z.boolean().catch(false)

/** `confirm` stays unknown: any wrong value, of any type, is a `confirmation_required` result, not a parse error. */
export const databaseDeleteRequestSchema = z.object({ confirm: z.unknown().optional() })
