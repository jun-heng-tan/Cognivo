import { z } from 'zod'
import { sessionIdSchema } from './common.schema'

/** The turn list's filters; they combine with AND, and `tools` matches any of its names (spec §7.2). Unknown keys are refused. */
export const turnFiltersSchema = z.strictObject({
  /** Turns that start with a typed prompt (not a slash command). */
  prompts: z.boolean(),
  /** Turns with a slash command entry (a command that starts the turn, or a built-in one inside it). */
  slash: z.boolean(),
  /** Turns with any tool call; ignored while `tools` names some. */
  toolCalls: z.boolean(),
  /** Turns that called any of these tools. */
  tools: z.array(z.string().max(200)).max(100),
  errors: z.boolean(),
  subagents: z.boolean(),
  compaction: z.boolean()
})
export type TurnFilters = z.output<typeof turnFiltersSchema>

export const transcriptTurnsQuerySchema = z.object({
  sessionId: sessionIdSchema,
  offset: z.number().int().min(0),
  /** 1 to 500. */
  limit: z.number().int().min(1).max(500),
  /** Applied to the whole session before paging. */
  filters: turnFiltersSchema.optional()
})
export type TranscriptTurnsQuery = z.output<typeof transcriptTurnsQuerySchema>

export const transcriptTurnQuerySchema = z.object({
  sessionId: sessionIdSchema,
  /** null is the "Session start" group. */
  turnId: z.string().max(200).nullable()
})
export type TranscriptTurnQuery = z.output<typeof transcriptTurnQuerySchema>

export const transcriptFindQuerySchema = z.object({
  sessionId: sessionIdSchema,
  /** Trimmed, then 1 to 200 characters. */
  query: z.string().trim().min(1).max(200),
  /** Only turns that pass these filters are searched, so Find steps through what the list shows. */
  filters: turnFiltersSchema.optional()
})
export type TranscriptFindQuery = z.output<typeof transcriptFindQuerySchema>
