// The app context owns the database connections, the import runner and the "resetting" flag,
// plus everything that opens, closes or clears them. It does not import electron, so it can be
// tested on its own: index.ts only connects Electron events (quit, crash, window) to it.
import type Database from 'better-sqlite3'
import type { ImportRunner } from '@main/worker/runner'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { createPricingService, type PricingService } from '@main/domains/pricing/service'
import { resetDatabase, type ResetResult } from '@main/store/reset'
import type { BootResult } from './boot'

export interface AppContextDeps {
  /** The opened database: the read/write connection and the read-only one. */
  boot: Extract<BootResult, { kind: 'ok' }>
  settings: SettingsStore
  /** Builds the runner. It is given a function that says whether a database reset is under way. */
  createRunner: (isResetting: () => boolean) => ImportRunner
  /** Drops the transcript cache (it reads from the database files that a reset deletes). */
  clearTranscripts: () => void
  deleteFiles: () => void
  /** Restarts the app after a reset. */
  relaunch: () => void
  /** Receives an error code only, never a message or path. */
  log: (event: string, code: string) => void
}

export interface AppContext {
  readonly db: Database.Database
  readonly readDb: Database.Database
  readonly runner: ImportRunner
  readonly pricingService: PricingService
  /** True from the start of a database delete; database channels then reject. */
  isResetting: () => boolean
  reset: () => Promise<ResetResult>
  shutdownRunner: (ms: number) => Promise<void>
  /**
   * Closes the read connection, then the main one, and forgets both. Does nothing if they are
   * already closed. By default an error from close() is thrown; with `ignoreErrors` each close is
   * attempted anyway and errors are dropped (used when the process is crashing).
   */
  closeHandles: (opts?: { ignoreErrors?: boolean }) => void
}

export function createAppContext(deps: AppContextDeps): AppContext {
  const { boot, settings } = deps
  // `undefined` means "already closed". These are the only references to the connections kept here.
  let store: Database.Database | undefined = boot.store
  let readStore: Database.Database | undefined = boot.readStore
  let resetting = false // true from the start of a database delete; database channels then reject

  const isResetting = (): boolean => resetting

  const closeHandles = (opts?: { ignoreErrors?: boolean }): void => {
    if (opts?.ignoreErrors) {
      // Crash path: try to close each one, whatever happens to the other.
      try {
        readStore?.close()
      } catch {
        // ignore: we are exiting anyway
      }
      readStore = undefined
      try {
        store?.close()
      } catch {
        // ignore
      }
      store = undefined
      return
    }
    readStore?.close()
    readStore = undefined
    store?.close()
    store = undefined
  }

  const runner = deps.createRunner(isResetting)

  const reset = (): Promise<ResetResult> =>
    resetDatabase({
      runner,
      markResetting: () => {
        resetting = true
      },
      clearResetting: () => {
        resetting = false
      },
      closeHandles: () => {
        deps.clearTranscripts()
        closeHandles()
      },
      deleteFiles: deps.deleteFiles,
      onDeleted: () => settings.clearAppliedHash(),
      relaunch: deps.relaunch,
      log: deps.log
    })

  return {
    // The connections never change while the app runs (a reset relaunches the app), so the values
    // handed out here stay the ones that registrars captured; database channels are guarded by
    // isResetting() while they could be closed.
    db: boot.store,
    readDb: boot.readStore,
    runner,
    pricingService: createPricingService(settings),
    isResetting,
    reset,
    shutdownRunner: (ms) => runner.shutdown(ms),
    closeHandles
  }
}
