import type { CallOutcome, CallRow } from './calls'
import type { Figure } from './common'
import type { TurnFigureRow } from './turn-figures'

export const transcriptChannels = {
  transcriptTurns: 'transcript:turns',
  transcriptTurn: 'transcript:turn',
  transcriptFind: 'transcript:find'
} as const

/** What a transcript entry is (spec §7.2). */
export type EntryKind =
  | 'prompt'
  | 'slash'
  | 'notification'
  | 'injected'
  | 'text'
  | 'thinking'
  | 'tool_call'
  | 'tool_result'
  | 'compaction'
  | 'system'

/** Why Claude Code's file could not be read. The renderer then falls back to the stored figures. */
export type TranscriptMissingReason = 'file_missing' | 'outside_sources' | 'unreadable'

/** The turn list's filters; they combine with AND, and `tools` matches any of its names (spec §7.2). */
export interface TurnFilters {
  /** Turns that start with a typed prompt (not a slash command). */
  prompts: boolean
  /** Turns with a slash command entry (a command that starts the turn, or a built-in one inside it). */
  slash: boolean
  /** Turns with any tool call; ignored while `tools` names some. */
  toolCalls: boolean
  /** Turns that called any of these tools. */
  tools: string[]
  errors: boolean
  subagents: boolean
  compaction: boolean
}

export interface TranscriptTurnsQuery {
  sessionId: string
  offset: number
  /** 1 to 500. */
  limit: number
  /** Applied to the whole session before paging. */
  filters?: TurnFilters
}

export interface TranscriptTurnQuery {
  sessionId: string
  /** null is the "Session start" group. */
  turnId: string | null
}

export interface TranscriptFindQuery {
  sessionId: string
  query: string
  /** Only turns that pass these filters are searched, so Find steps through what the list shows. */
  filters?: TurnFilters
}

/** One turn found in the file, joined with its stored figures. Text is read from the file and never stored. */
export interface TurnSummary {
  /** null is the "Session start" group. */
  turnId: string | null
  /** 1-based; null for "Session start". */
  number: number | null
  /** The first 200 characters of the prompt, whitespace collapsed; empty for "Session start". */
  preview: string
  /** The kinds of entry in the turn, for filters. */
  kinds: EntryKind[]
  /** How many entries the turn has ("n entries before your first prompt" on Session start). */
  entries: number
  /** null when the turn was written after the last sync. */
  figures: TurnFigureRow | null
}

export interface TranscriptToolInput {
  /** The file path, command, pattern, url, description or skill, cut to 300 characters. */
  summary: string
  /** Edit and MultiEdit. */
  edit?: { old: string; new: string }[]
  /** Write. */
  write?: string
}

export type TranscriptEntry =
  | { kind: 'prompt' | 'text' | 'thinking' | 'notification'; text: string }
  | { kind: 'injected'; label: string; text: string }
  | { kind: 'slash'; command: string; args: string; output: string | null }
  | {
      kind: 'compaction'
      trigger: string | null
      preTokens: number | null
      postTokens: number | null
      summary: string | null
    }
  | { kind: 'system'; subtype: string; text: string | null }
  | {
      kind: 'tool'
      /** The tool use id. */
      callKey: string
      tool: string
      mcpServer: string | null
      at: string | null
      input: TranscriptToolInput
      output: string | null
      outputTruncated: boolean
      outcome: CallOutcome
      responseCost: Figure<number>
      sharedBy: number
    }
  | {
      kind: 'subagent'
      callKey: string
      agentId: string
      agentType: string | null
      description: string | null
      run: NonNullable<CallRow['run']>
      /** null when the subagent file could not be read (see `missing`). */
      entries: TranscriptEntry[] | null
      missing?: TranscriptMissingReason
    }

export interface TurnContent {
  turnId: string | null
  entries: TranscriptEntry[]
}

/** Without the file, nothing is returned but the reason. */
export type TranscriptOutcome<T> =
  ({ status: 'ok' } & T) | { status: 'missing'; reason: TranscriptMissingReason }

export type TranscriptTurnsResult =
  | {
      ok: true
      data: TranscriptOutcome<{
        /** All turns in the session. */
        total: number
        /** The turns that pass the filters (equals `total` without filters). */
        matched: number
        /** The page of matched turns. */
        turns: TurnSummary[]
        /** Tool calls per tool over the whole session, for the tool picker. */
        toolCounts: { tool: string; calls: number }[]
        skippedLines: number
      }>
    }
  | { ok: false; error: 'no_consent' | 'not_found' }

export type TranscriptTurnResult =
  | { ok: true; data: TranscriptOutcome<{ content: TurnContent }> }
  | { ok: false; error: 'no_consent' | 'not_found' }

export type TranscriptFindResult =
  | {
      ok: true
      data: TranscriptOutcome<{
        /** `index` is the turn's position in the filtered list `transcript:turns` pages over. */
        matches: { turnId: string | null; count: number; index: number }[]
      }>
    }
  | { ok: false; error: 'no_consent' | 'not_found' }

export interface TranscriptApi {
  transcript: {
    turns: (query: TranscriptTurnsQuery) => Promise<TranscriptTurnsResult>
    turn: (query: TranscriptTurnQuery) => Promise<TranscriptTurnResult>
    find: (query: TranscriptFindQuery) => Promise<TranscriptFindResult>
  }
}
