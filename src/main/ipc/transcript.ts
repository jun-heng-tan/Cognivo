// The transcript channels (spec §3.1, §7.2): message text read from Claude Code's own file on demand, held in
// memory in main and never stored or logged. Pure Node handlers (no Electron imports); main wires them up.
import type Database from 'better-sqlite3'
import type {
  TranscriptFindQuery,
  TranscriptFindResult,
  TranscriptTurnQuery,
  TranscriptTurnResult,
  TranscriptTurnsQuery,
  TranscriptTurnsResult,
  TurnFilters
} from '@shared/ipc-contract'
import { matchesTurn } from '@shared/turn-filter'
import type { ScopedLogger } from '@main/logging/logger'
import type { SettingsStore } from '@main/settings/settings-store'
import { findInTranscript, resolveSubagents } from '@main/transcript/build'
import { evictSession, getTranscript } from '@main/transcript/cache'
import { granted } from './guard'
import { isSessionId } from './sessions'

const MAX_LIMIT = 500
const MAX_TURN_ID = 200
const MAX_QUERY = 200
const MAX_TOOLS = 100
const MAX_TOOL_NAME = 200
const FILTER_FLAGS = ['prompts', 'slash', 'toolCalls', 'errors', 'subagents', 'compaction'] as const

const asObject = (input: unknown): Record<string, unknown> => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Invalid transcript query')
  }
  return input as Record<string, unknown>
}

/** Validates untrusted turn filters: only the known keys, booleans, and a bounded list of tool names. */
function parseFilters(input: unknown): TurnFilters {
  const f = asObject(input)
  const known = new Set<string>([...FILTER_FLAGS, 'tools'])
  if (
    Object.keys(f).some((k) => !known.has(k)) ||
    FILTER_FLAGS.some((k) => typeof f[k] !== 'boolean') ||
    !Array.isArray(f.tools) ||
    f.tools.length > MAX_TOOLS ||
    f.tools.some((t) => typeof t !== 'string' || t.length > MAX_TOOL_NAME)
  )
    throw new Error('Invalid transcript query')
  return {
    prompts: f.prompts as boolean,
    slash: f.slash as boolean,
    toolCalls: f.toolCalls as boolean,
    tools: f.tools as string[],
    errors: f.errors as boolean,
    subagents: f.subagents as boolean,
    compaction: f.compaction as boolean
  }
}

/** Validates an untrusted turns query; throws on anything off (the message never repeats the input). */
export function parseTurnsQuery(input: unknown): TranscriptTurnsQuery {
  const q = asObject(input)
  if (
    !isSessionId(q.sessionId) ||
    typeof q.offset !== 'number' ||
    !Number.isInteger(q.offset) ||
    q.offset < 0 ||
    typeof q.limit !== 'number' ||
    !Number.isInteger(q.limit) ||
    q.limit < 1 ||
    q.limit > MAX_LIMIT
  )
    throw new Error('Invalid transcript query')
  return {
    sessionId: q.sessionId,
    offset: q.offset,
    limit: q.limit,
    ...(q.filters === undefined ? {} : { filters: parseFilters(q.filters) })
  }
}

export function parseTurnQuery(input: unknown): TranscriptTurnQuery {
  const q = asObject(input)
  if (
    !isSessionId(q.sessionId) ||
    !(q.turnId === null || (typeof q.turnId === 'string' && q.turnId.length <= MAX_TURN_ID))
  )
    throw new Error('Invalid transcript query')
  return { sessionId: q.sessionId, turnId: q.turnId }
}

export function parseFindQuery(input: unknown): TranscriptFindQuery {
  const q = asObject(input)
  const text = typeof q.query === 'string' ? q.query.trim() : ''
  if (!isSessionId(q.sessionId) || text.length < 1 || text.length > MAX_QUERY)
    throw new Error('Invalid transcript query')
  return {
    sessionId: q.sessionId,
    query: text,
    ...(q.filters === undefined ? {} : { filters: parseFilters(q.filters) })
  }
}

export interface TranscriptDeps {
  db: Database.Database
  settings: SettingsStore
  /** The folders a sync reads; the file must be inside one. */
  sourceRoots: () => string[]
  log: ScopedLogger
}

/** True when the session is stored. A session that is gone (retention, delete) also drops its cache. */
function exists(db: Database.Database, sessionId: string): boolean {
  const row = db.prepare('SELECT 1 FROM sessions WHERE session_id = ?').get(sessionId)
  if (!row) evictSession(sessionId)
  return row !== undefined
}

export async function handleTranscriptTurns(
  input: unknown,
  d: TranscriptDeps
): Promise<TranscriptTurnsResult> {
  if (!granted(d.settings)) return { ok: false, error: 'no_consent' }
  const q = parseTurnsQuery(input)
  if (!exists(d.db, q.sessionId)) return { ok: false, error: 'not_found' }
  const r = await getTranscript(d.db, q.sessionId, d.sourceRoots(), d.log)
  if (r.status === 'missing') return { ok: true, data: r }
  const t = r.transcript
  const f = q.filters
  const matched = f ? t.summaries.filter((s) => matchesTurn(f, s)) : t.summaries
  return {
    ok: true,
    data: {
      status: 'ok',
      total: t.summaries.length,
      matched: matched.length,
      turns: matched.slice(q.offset, q.offset + q.limit),
      toolCounts: t.toolCounts,
      skippedLines: t.skippedLines
    }
  }
}

export async function handleTranscriptTurn(
  input: unknown,
  d: TranscriptDeps
): Promise<TranscriptTurnResult> {
  if (!granted(d.settings)) return { ok: false, error: 'no_consent' }
  const q = parseTurnQuery(input)
  if (!exists(d.db, q.sessionId)) return { ok: false, error: 'not_found' }
  const r = await getTranscript(d.db, q.sessionId, d.sourceRoots(), d.log)
  if (r.status === 'missing') return { ok: true, data: r }
  const group = r.transcript.byTurn.get(q.turnId)
  if (!group) return { ok: false, error: 'not_found' }
  await resolveSubagents(d.db, r.transcript, group.entries, d.sourceRoots())
  return {
    ok: true,
    data: { status: 'ok', content: { turnId: group.turnId, entries: group.entries } }
  }
}

export async function handleTranscriptFind(
  input: unknown,
  d: TranscriptDeps
): Promise<TranscriptFindResult> {
  if (!granted(d.settings)) return { ok: false, error: 'no_consent' }
  const q = parseFindQuery(input)
  if (!exists(d.db, q.sessionId)) return { ok: false, error: 'not_found' }
  const r = await getTranscript(d.db, q.sessionId, d.sourceRoots(), d.log)
  if (r.status === 'missing') return { ok: true, data: r }
  const t = r.transcript
  const f = q.filters
  // Position in the list `transcript:turns` pages over with the same filters.
  const position = new Map<string | null, number>()
  t.summaries.filter((s) => !f || matchesTurn(f, s)).forEach((s, i) => position.set(s.turnId, i))
  const matches = findInTranscript(t, q.query).flatMap((m) => {
    const index = position.get(m.turnId)
    return index === undefined ? [] : [{ ...m, index }]
  })
  return { ok: true, data: { status: 'ok', matches } }
}
