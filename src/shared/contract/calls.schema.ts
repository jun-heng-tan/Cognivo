import { z } from 'zod'
import { sessionIdSchema } from './common.schema'

export const callSortSchema = z.object({
  by: z.enum(['time', 'cost']),
  dir: z.enum(['asc', 'desc'])
})
export type CallSort = z.output<typeof callSortSchema>

/** Filters combine with AND; `tools` matches any of its names. */
export const callQuerySchema = z.object({
  sessionId: sessionIdSchema,
  errors: z.boolean(),
  subagents: z.boolean(),
  rejected: z.boolean(),
  tools: z.array(z.string().max(200)).max(200),
  sort: callSortSchema
})
export type CallQuery = z.output<typeof callQuerySchema>
