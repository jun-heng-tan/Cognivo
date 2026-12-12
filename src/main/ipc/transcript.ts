// The transcript channels (spec §3.1, §7.2): message text read from Claude Code's own file on demand, held in
// memory in main and never stored or logged. Pure Node handlers (no Electron imports); main wires them up.
import type Database from 'better-sqlite3'
import {
  transcriptFindQuerySchema,
  transcriptTurnQuerySchema,
  transcriptTurnsQuerySchema
} from '@shared/contract/transcript.schema'
import type {
  TranscriptFindQuery,
  TranscriptFindResult,
  TranscriptTurnQuery,
  TranscriptTurnResult,
  TranscriptTurnsQuery,
  TranscriptTurnsResult
} from '@shared/ipc-contract'
import { matchesTurn } from '@shared/turn-filter'
import type { ScopedLogger } from '@main/logging/logger'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { findInTranscript, resolveSubagents } from '@main/domains/transcript/build'
import { evictSession, getTranscript } from '@main/domains/transcript/cache'
import { granted, parseOrThrow } from './guard'

const INVALID = 'Invalid transcript query'

/** Validates an untrusted turns query; throws on anything off (the message never repeats the input). */
export function parseTurnsQuery(input: unknown): TranscriptTurnsQuery {
  return parseOrThrow(transcriptTurnsQuerySchema, input, INVALID)
}

export function parseTurnQuery(input: unknown): TranscriptTurnQuery {
  return parseOrThrow(transcriptTurnQuerySchema, input, INVALID)
}

export function parseFindQuery(input: unknown): TranscriptFindQuery {
  return parseOrThrow(transcriptFindQuerySchema, input, INVALID)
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
