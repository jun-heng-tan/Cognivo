import type Database from 'better-sqlite3'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { code, type LogFields } from '@shared/log-types'
import type { ScopedLogger } from '@main/logging/logger'
import {
  addLabelName,
  deleteLabelName,
  getLabelList,
  renameLabelName
} from '@main/domains/sessions/label-operations'
import {
  bulkUpdateSessions,
  getCalls,
  getSession,
  getSessionList,
  getSubagentDescriptions,
  getTurnFigures,
  updateSession
} from '@main/domains/sessions/operations'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import type { Handle } from './guard'

export interface SessionsIpcDeps {
  settings: SettingsStore
  /** Read-only connection. */
  readDb: Database.Database
  /** Write connection (session labels and label names). */
  db: Database.Database
  /** The folders a sync reads. */
  getSources: () => string[]
}

type Outcome = { ok: true } | { ok: false; error: string }
const outcomeFields = (r: Outcome): LogFields =>
  r.ok ? { ok: true } : { ok: false, code: code(r.error) }

/** The Sessions screen channels: list, detail, calls, turn figures, subagents and label edits. */
export function registerSessionsHandlers(
  handle: Handle,
  deps: SessionsIpcDeps,
  log: ScopedLogger
): void {
  const { settings, readDb, db } = deps
  handle(IPC_CHANNELS.sessionsList, { db: true }, (input: unknown) =>
    getSessionList(input, readDb, settings)
  )
  handle(IPC_CHANNELS.sessionsGet, { db: true }, (input: unknown) =>
    getSession(input, readDb, settings)
  )
  handle(IPC_CHANNELS.sessionsCalls, { db: true }, (input: unknown) =>
    getCalls(input, readDb, settings)
  )
  handle(IPC_CHANNELS.sessionsTurnFigures, { db: true }, (input: unknown) =>
    getTurnFigures(input, readDb, settings)
  )
  handle(IPC_CHANNELS.sessionsSubagentDescriptions, { db: true }, (input: unknown) =>
    getSubagentDescriptions(input, readDb, settings, deps.getSources)
  )
  handle(
    IPC_CHANNELS.sessionsUpdate,
    { db: true, after: (r) => log.info('sessions.update', outcomeFields(r)) },
    (input: unknown) => updateSession(input, db, settings)
  )
  handle(
    IPC_CHANNELS.sessionsBulkUpdate,
    { db: true, after: (r) => log.info('sessions.bulk_update', outcomeFields(r)) },
    (input: unknown) => bulkUpdateSessions(input, db, settings)
  )
  handle(IPC_CHANNELS.labelsList, { db: true }, () => getLabelList(readDb, settings))
  handle(
    IPC_CHANNELS.labelsAdd,
    { db: true, after: (r) => log.info('labels.add', outcomeFields(r)) },
    (input: unknown) => addLabelName(input, db, settings)
  )
  handle(
    IPC_CHANNELS.labelsRename,
    { db: true, after: (r) => log.info('labels.rename', outcomeFields(r)) },
    (input: unknown) => renameLabelName(input, db, settings)
  )
  handle(
    IPC_CHANNELS.labelsDelete,
    { db: true, after: (r) => log.info('labels.delete', outcomeFields(r)) },
    (input: unknown) => deleteLabelName(input, db, settings)
  )
}
