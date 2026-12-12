import { z } from 'zod'
import { SESSION_SORTS } from '../sessions'
import { ymdSchema } from './common.schema'

const score = z.number().int().min(1).max(5)

/** A rating range (1 to 5, inclusive), only sessions not rated, or any. */
export const ratingFilterSchema = z.union([
  z.null(),
  z.literal('not_rated'),
  z.object({ min: score, max: score }).refine((r) => r.min <= r.max)
])
export type RatingFilter = z.output<typeof ratingFilterSchema>

/** Names to match on: 1 to 200 characters each, repeats dropped (first occurrence wins). */
const matchList = z
  .array(z.string().min(1).max(200))
  .max(50)
  .transform((values) => [...new Set(values)])

/** Sessions list filters. Dates are whole local days ('YYYY-MM-DD', inclusive) of the session start. */
export const sessionListQuerySchema = z
  .object({
    page: z.number().int().min(1),
    sort: z.enum(SESSION_SORTS),
    /** Matches title, project, task, tags and rating note, case-insensitive. Empty means no search. */
    search: z.string().max(200),
    /** Project names (last folder segment, or "Unknown"); empty means all. */
    projects: matchList,
    /** Normalized model ids; a session matches if any response used one. Empty means all. */
    models: matchList,
    /** Task type names; a session matches if it has any of them. Empty means all. */
    taskTypes: matchList,
    /** Task names; empty means all. */
    tasks: matchList,
    /** Tag names; a session matches if it has any of them. Empty means all. */
    tags: matchList,
    rating: ratingFilterSchema,
    from: ymdSchema.nullable(),
    to: ymdSchema.nullable()
  })
  .refine((q) => q.from === null || q.to === null || q.from <= q.to)
export type SessionListQuery = z.output<typeof sessionListQuerySchema>
