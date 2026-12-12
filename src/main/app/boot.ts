// Opens the database, or reports why it cannot be used. No electron import, so it is unit-testable.
import type Database from 'better-sqlite3'
import type { ScopedLogger } from '@main/logging/logger'
import { openReadOnly, openStore, StoreOpenError } from '@main/store/connection'
import { NewerSchemaError, type Migration } from '@main/store/migrate'
import type { RecoveryCode } from '@shared/ipc-contract'

export type BootResult =
  | { kind: 'ok'; store: Database.Database; readStore: Database.Database }
  | {
      kind: 'recovery'
      code: RecoveryCode
      userVersion?: number
      appSchemaVersion?: number
    }

/** Never throws. Real errors go to the log; the caller gets codes only. No handle stays open on failure. */
export function openDatabaseOrRecover(
  dbPath: string,
  log: ScopedLogger,
  migrations?: Migration[]
): BootResult {
  let store: Database.Database
  try {
    store = openStore(dbPath, log, migrations)
  } catch (e) {
    if (e instanceof NewerSchemaError) {
      log.error('boot.newer_version', e)
      return {
        kind: 'recovery',
        code: 'newer_version',
        userVersion: e.userVersion,
        appSchemaVersion: e.appSchemaVersion
      }
    }
    const code: RecoveryCode = e instanceof StoreOpenError ? 'cannot_open' : 'migration_failed'
    log.error(`boot.${code}`, e)
    return { kind: 'recovery', code }
  }
  try {
    const readStore = openReadOnly(dbPath)
    return { kind: 'ok', store, readStore }
  } catch (e) {
    log.error('boot.cannot_open', e)
    try {
      store.close()
    } catch {
      // ignore
    }
    return { kind: 'recovery', code: 'cannot_open' }
  }
}
