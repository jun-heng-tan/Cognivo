import { z } from 'zod'
import { parseYmd } from '../ymd'

/** A non-empty session id of sane length. */
export const sessionIdSchema = z.string().min(1).max(200)

/** A real calendar day, 'YYYY-MM-DD'. */
export const ymdSchema = z.string().refine((s) => parseYmd(s) !== null)
