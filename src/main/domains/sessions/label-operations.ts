import type Database from 'better-sqlite3'
import type {
  LabelAddResult,
  LabelDeleteResult,
  LabelRenameResult,
  LabelsListResult
} from '@shared/ipc-contract'
import {
  addLabel,
  deleteLabel,
  listLabels,
  parseLabelAdd,
  parseLabelDelete,
  parseLabelRename,
  renameLabel
} from './label-names'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { isBusy } from '@main/store/errors'
import { granted } from '@main/domains/settings/consent'

/** Every label name with its session count, from the read connection. */
export function getLabelList(db: Database.Database, settings: SettingsStore): LabelsListResult {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  return { ok: true, data: listLabels(db) }
}

/** Consent, then validation (throws), then one transaction; a busy database is a typed result (plan D13). */
function change<Request, R>(
  settings: SettingsStore,
  request: Request | null,
  run: (request: Request) => R
): R | { ok: false; error: 'no_consent' | 'busy' } {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  if (request === null) throw new Error('Invalid label request')
  try {
    return run(request)
  } catch (e) {
    if (isBusy(e)) return { ok: false, error: 'busy' }
    throw e
  }
}

export const addLabelName = (
  input: unknown,
  db: Database.Database,
  settings: SettingsStore
): LabelAddResult => change(settings, parseLabelAdd(input), (r) => addLabel(db, r))

export const renameLabelName = (
  input: unknown,
  db: Database.Database,
  settings: SettingsStore
): LabelRenameResult => change(settings, parseLabelRename(input), (r) => renameLabel(db, r))

export const deleteLabelName = (
  input: unknown,
  db: Database.Database,
  settings: SettingsStore
): LabelDeleteResult => change(settings, parseLabelDelete(input), (r) => deleteLabel(db, r))
