import { randomUUID } from 'node:crypto'
import { sourcePathRequestSchema, sourceRemoveRequestSchema } from '@shared/contract/sources.schema'
import type {
  ImportStartResult,
  SourceAddResult,
  SourceCompleteSetupResult,
  SourceRemoveResult,
  SourcesListResult
} from '@shared/ipc-contract'
import type { SettingsStore } from '@main/domains/settings'
import { defaultSourcePath, type PathOptions } from './paths'
import { sourceStatus } from './status'
import { validateSource } from './validate'
import { parseInput } from '@shared/parse-input'

export interface SourcesDeps {
  settings: SettingsStore
  homedir: string
  env: Record<string, string | undefined>
  /** Injected so the handler stays testable; production wraps dialog.showOpenDialog. */
  showFolderDialog: () => Promise<string | null>
  newId?: () => string
}

const opts = (d: SourcesDeps): PathOptions => ({ homedir: d.homedir })
const existingPaths = (d: SourcesDeps): string[] => d.settings.getSources().map((s) => s.path)

/** Reads `{ path: string }`; null for any other shape. */
export function parsePathInput(input: unknown): string | null {
  return parseInput(sourcePathRequestSchema, input)?.path ?? null
}

export function getDefaultSource(d: SourcesDeps): { path: string } {
  return { path: defaultSourcePath(d.env, d.homedir) }
}

/**
 * Returns the status recorded when each source was confirmed; it is not re-checked here.
 * A source saved before status was recorded is scanned once and the result stored.
 */
export function listSources(d: SourcesDeps): SourcesListResult {
  if (d.settings.getConsentState().status !== 'granted') return { ok: false, error: 'no_consent' }
  let backfilled = false
  const stored = d.settings.getSources().map((s) => {
    if (s.status !== undefined && s.sessionFiles !== undefined) return s
    backfilled = true
    return { ...s, ...sourceStatus(s.path) }
  })
  if (backfilled) d.settings.setSources(stored)
  const sources = stored.map((s) => ({
    id: s.id,
    path: s.path,
    lastSyncedAt: s.lastSyncedAt,
    status: s.status ?? 'not_found',
    sessionFiles: s.sessionFiles ?? 0
  }))
  return { ok: true, sources }
}

export async function browseForSource(d: SourcesDeps): Promise<{ path: string | null }> {
  return { path: await d.showFolderDialog() }
}

/** Saves the source and flags the "Sync now" prompt. Never starts a sync. */
export function addSource(input: unknown, d: SourcesDeps): SourceAddResult {
  const path = parsePathInput(input)
  if (path === null) return { ok: false, code: 'invalid_input' }
  const v = validateSource(path, existingPaths(d), opts(d))
  if (v.level === 'error') return { ok: false, code: v.code }
  const id = (d.newId ?? randomUUID)()
  d.settings.setSources([
    ...d.settings.getSources(),
    { id, path: v.normalised, lastSyncedAt: null, ...sourceStatus(v.normalised) }
  ])
  d.settings.setSourcesChangedSinceSync(true)
  return { ok: true, id, path: v.normalised, code: v.code }
}

/** Removes the setting only; imported data is never deleted. Never starts a sync. */
export function removeSource(input: unknown, d: SourcesDeps): SourceRemoveResult {
  const request = parseInput(sourceRemoveRequestSchema, input)
  if (request === null) return { ok: false, code: 'invalid_input' }
  const { id } = request
  const current = d.settings.getSources()
  if (!current.some((s) => s.id === id)) return { ok: false, code: 'not_found' }
  d.settings.setSources(current.filter((s) => s.id !== id))
  d.settings.setSourcesChangedSinceSync(true)
  return { ok: true }
}

/** First-run only: consent granted and no sources yet. Saves the source, then one sync. */
export function completeSourceSetup(
  input: unknown,
  d: SourcesDeps,
  runner: { start: () => ImportStartResult }
): SourceCompleteSetupResult {
  if (d.settings.getConsentState().status !== 'granted') return { ok: false, code: 'no_consent' }
  if (d.settings.getSources().length > 0) return { ok: false, code: 'already_setup' }
  const path = parsePathInput(input)
  if (path === null) return { ok: false, code: 'invalid_input' }
  const v = validateSource(path, [], opts(d))
  if (v.level === 'error') return { ok: false, code: v.code }
  const id = (d.newId ?? randomUUID)()
  d.settings.setSources([
    { id, path: v.normalised, lastSyncedAt: null, ...sourceStatus(v.normalised) }
  ])
  // The sync that starts now covers the new source, so there is nothing pending.
  d.settings.setSourcesChangedSinceSync(false)
  return { ok: true, started: runner.start().started }
}
