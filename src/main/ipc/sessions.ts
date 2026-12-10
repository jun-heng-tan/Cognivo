import type Database from 'better-sqlite3'
import type {
  BulkUpdateResult,
  CallQuery,
  CallsResult,
  SessionDetailResult,
  SessionListResult,
  SessionUpdateResult,
  SubagentDescriptionsResult,
  TurnFiguresResult
} from '@shared/ipc-contract'
import { bulkUpdateLabels, parseBulkEdit } from '@main/sessions/bulk-edit'
import { listSessions, parseSessionListQuery } from '@main/sessions/queries'
import { listCalls } from '@main/sessions/calls'
import { getSessionDetail } from '@main/sessions/detail'
import { turnFigures } from '@main/sessions/turns'
import { parseLabelUpdate, updateSessionLabels } from '@main/sessions/labels'
import type { SettingsStore } from '@main/settings/settings-store'
import { readSubagentDescriptions } from '@main/sessions/subagent-descriptions'
import { granted, isBusy } from './guard'

/**
 * Refuses unless consent is granted (typed result, not a throw). Validates the untrusted query
 * and reads on the read connection. Throws on an invalid query.
 */
export function handleSessionsList(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore
): SessionListResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  const query = parseSessionListQuery(input)
  if (query === null) throw new Error('Invalid sessions query')
  return { ok: true, data: listSessions(db, query) }
}

export const isSessionId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 200

/** One session's detail from the read connection. Throws on an invalid id. */
export function handleSessionsGet(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore
): SessionDetailResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  if (!isSessionId(input)) throw new Error('Invalid session id')
  const detail = getSessionDetail(db, input)
  return detail ? { ok: true, data: detail } : { ok: false, error: 'not_found' }
}

/** Validates an untrusted Calls query; throws on anything off. */
export function parseCallQuery(input: unknown): CallQuery {
  const q = input as Record<string, unknown> | null
  const sort = q?.sort as Record<string, unknown> | null | undefined
  if (
    typeof q !== 'object' ||
    q === null ||
    !isSessionId(q.sessionId) ||
    typeof q.errors !== 'boolean' ||
    typeof q.subagents !== 'boolean' ||
    typeof q.rejected !== 'boolean' ||
    !Array.isArray(q.tools) ||
    q.tools.length > 200 ||
    !q.tools.every((t) => typeof t === 'string' && t.length <= 200) ||
    typeof sort !== 'object' ||
    sort === null ||
    (sort.by !== 'time' && sort.by !== 'cost') ||
    (sort.dir !== 'asc' && sort.dir !== 'desc')
  )
    throw new Error('Invalid calls query')
  return {
    sessionId: q.sessionId,
    errors: q.errors,
    subagents: q.subagents,
    rejected: q.rejected,
    tools: q.tools as string[],
    sort: { by: sort.by, dir: sort.dir }
  }
}

/** One session's tool calls, filtered and sorted, from stored data. Throws on an invalid query. */
export function handleSessionsCalls(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore
): CallsResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  const query = parseCallQuery(input)
  const page = listCalls(db, query.sessionId, query)
  return page ? { ok: true, data: page } : { ok: false, error: 'not_found' }
}

/** One session's per-turn figures from stored data. Throws on an invalid id. */
export function handleSessionsTurnFigures(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore
): TurnFiguresResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  if (!isSessionId(input)) throw new Error('Invalid session id')
  const data = turnFigures(db, input)
  return data ? { ok: true, data } : { ok: false, error: 'not_found' }
}

/** Subagent descriptions from Claude Code's files, read on demand and never stored. Throws on an invalid id. */
export async function handleSubagentDescriptions(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore,
  sourceRoots: () => string[]
): Promise<SubagentDescriptionsResult> {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  if (!isSessionId(input)) throw new Error('Invalid session id')
  return { ok: true, data: await readSubagentDescriptions(db, input, sourceRoots()) }
}

/**
 * Saves every label field in one transaction on the write connection (plan D13): a sync keeps running,
 * and a write that waits past busy_timeout returns 'busy' so the renderer keeps the edits.
 * Throws on an invalid update. Returns the fresh detail.
 */
export function handleSessionsUpdate(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore,
  now?: string
): SessionUpdateResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  const update = parseLabelUpdate(input)
  if (update === null) throw new Error('Invalid session update')
  try {
    if (updateSessionLabels(db, update, now) === 'not_found')
      return { ok: false, error: 'not_found' }
  } catch (e) {
    if (isBusy(e)) return { ok: false, error: 'busy' }
    throw e
  }
  const detail = getSessionDetail(db, update.sessionId)
  return detail ? { ok: true, data: detail } : { ok: false, error: 'not_found' }
}

/** Applies one edit to several sessions in one transaction (spec §6.3). Throws on an invalid edit. */
export function handleSessionsBulkUpdate(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore,
  now?: string
): BulkUpdateResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  const edit = parseBulkEdit(input)
  if (edit === null) throw new Error('Invalid bulk edit')
  try {
    const r = bulkUpdateLabels(db, edit, now)
    return typeof r === 'string' ? { ok: false, error: r } : { ok: true, data: r }
  } catch (e) {
    if (isBusy(e)) return { ok: false, error: 'busy' }
    throw e
  }
}
