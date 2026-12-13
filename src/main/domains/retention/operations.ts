import type Database from 'better-sqlite3'
import { retentionRequestSchema } from '@shared/contract/data.schema'
import type {
  DataSummaryResult,
  RetentionDirection,
  RetentionPreviewResult,
  RetentionSaveResult,
  RetentionSetting
} from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { getStoredDataSummary } from '@main/store/repositories/stored-data-summary'
import { cutoffFor } from '@main/common/retention-cutoff'
import { applyRetention, previewRetention } from './index'

export interface RetentionDeps {
  settings: SettingsStore
  runner: {
    status: () => { state: string }
    shutdown: () => Promise<void>
  }
  /** Read-only connection, used for previews. */
  readDb: Database.Database
  /** Write connection, used for the delete. */
  db: Database.Database
  now?: () => number
  /** Called after a save settles: held transcript text may belong to sessions retention removed. */
  onDataRemoved: () => void
}

/** Nothing here returns paths or titles. */
export function summarizeStoredData(
  settings: SettingsStore,
  readDb: Database.Database,
  dbPath: string
): DataSummaryResult {
  // Revoked is allowed so Settings can show what is still stored (aggregates only).
  const status = settings.getConsentState().status
  if (status !== 'granted' && status !== 'revoked') return { ok: false, error: 'no_consent' }
  return { ok: true, data: getStoredDataSummary(readDb, dbPath) }
}

export function getRetentionSetting(settings: SettingsStore): RetentionSetting {
  return { days: settings.getRetention().days }
}

/** Reads `{ days }`; undefined when it is not null or a positive integer within bounds. */
export function parseDays(input: unknown): number | null | undefined {
  return parseInput(retentionRequestSchema, input)?.days
}

/** null (Forever) is the longest period. */
export function directionOf(current: number | null, next: number | null): RetentionDirection {
  if (current === next) return 'same'
  if (next === null) return 'longer'
  if (current === null) return 'shorter'
  return next < current ? 'shorter' : 'longer'
}

function countFor(
  db: Database.Database,
  days: number | null,
  direction: RetentionDirection,
  now: number
): number {
  if (direction !== 'shorter') return 0
  const cutoff = cutoffFor(days, now)
  return cutoff ? previewRetention(db, cutoff.iso).sessionsToDelete : 0
}

export function previewRetentionChange(
  input: unknown,
  d: Pick<RetentionDeps, 'settings' | 'readDb' | 'now'>
): RetentionPreviewResult {
  const days = parseDays(input)
  if (days === undefined) return { ok: false, code: 'invalid_days' }
  const direction = directionOf(d.settings.getRetention().days, days)
  const sessionsToDelete = countFor(d.readDb, days, direction, (d.now ?? Date.now)())
  return { ok: true, sessionsToDelete, direction }
}

/** Held transcript text is dropped afterwards, because retention may have removed its sessions. */
export async function saveRetentionChange(
  input: unknown,
  d: RetentionDeps
): Promise<RetentionSaveResult> {
  const result = await applyRetentionChange(input, d)
  d.onDataRemoved()
  return result
}

async function applyRetentionChange(
  input: unknown,
  d: RetentionDeps
): Promise<RetentionSaveResult> {
  const request = parseInput(retentionRequestSchema, input)
  if (request === null) return { ok: false, code: 'invalid_days' }
  const { days, confirm } = request
  const now = d.now ?? Date.now
  const direction = directionOf(d.settings.getRetention().days, days)
  if (direction === 'same') return { ok: true, sessionsDeleted: 0, direction }

  if (
    direction === 'shorter' &&
    countFor(d.db, days, direction, now()) > 0 &&
    confirm !== 'DELETE'
  ) {
    return { ok: false, code: 'confirmation_required' }
  }

  // A sync must never write while rows are deleted: stop it and wait for the worker to exit.
  await d.runner.shutdown()
  // No awaits below: nothing can start a sync between this check and the delete.
  if (d.runner.status().state === 'running') return { ok: false, code: 'sync_running' }
  try {
    d.settings.setRetention({ days })
  } catch (e) {
    if (e instanceof RangeError) return { ok: false, code: 'invalid_days' }
    throw e
  }
  let sessionsDeleted = 0
  if (direction === 'shorter') {
    const cutoff = cutoffFor(days, now())
    if (cutoff) sessionsDeleted = applyRetention(d.db, cutoff.iso).sessionsDeleted
  }
  // A longer period only takes effect when the next sync re-imports: raise the "Sync now" prompt.
  // Mirrors a re-grant: no prompt when there are no sources to sync.
  if (direction === 'longer' && d.settings.getSources().length > 0) {
    d.settings.setSourcesChangedSinceSync(true)
  }
  return { ok: true, sessionsDeleted, direction }
}
