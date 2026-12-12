import type Database from 'better-sqlite3'
import { callQuerySchema } from '@shared/contract/calls.schema'
import { sessionIdSchema } from '@shared/contract/common.schema'
import { parseOrThrow } from '@shared/parse-input'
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
import { bulkUpdateLabels, parseBulkEdit } from './bulk-edit'
import { listSessions, parseSessionListQuery } from './queries'
import { listCalls } from './calls'
import { getSessionDetail } from './detail'
import { turnFigures } from './turns'
import { parseLabelUpdate, updateSessionLabels } from './labels'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { readSubagentDescriptions } from './subagent-descriptions'
import { isBusy } from '@main/store/errors'
import { granted } from '@main/domains/settings/consent'

/** A non-empty session id of sane length. */
const isSessionId = (v: unknown): v is string => sessionIdSchema.safeParse(v).success

/**
 * Refuses unless consent is granted (typed result, not a throw). Validates the untrusted query
 * and reads on the read connection. Throws on an invalid query.
 */
export function getSessionList(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore
): SessionListResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  const query = parseSessionListQuery(input)
  if (query === null) throw new Error('Invalid sessions query')
  return { ok: true, data: listSessions(db, query) }
}

/** One session's detail from the read connection. Throws on an invalid id. */
export function getSession(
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
  return parseOrThrow(callQuerySchema, input, 'Invalid calls query')
}

/** One session's tool calls, filtered and sorted, from stored data. Throws on an invalid query. */
export function getCalls(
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
export function getTurnFigures(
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
export async function getSubagentDescriptions(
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
export function updateSession(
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
export function bulkUpdateSessions(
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
