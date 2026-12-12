import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import type { BootInfo } from '@shared/ipc-contract'
import { code } from '@shared/log-types'
import type Database from 'better-sqlite3'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import type { PricingService } from '@main/domains/pricing/service'
import type { SourcesDeps } from '@main/domains/sources/operations'
import type { UnsavedGuard } from '@main/app/unsaved-guard'
import type { BootResult } from '@main/app/boot'
import { bootInfoFrom } from '@main/app/recovery'
import { getLogDir } from '@main/logging/logger'
import { getLogger } from '@main/logging/main-logger'
import { deleteDatabaseFiles, resetDatabase, type ResetResult } from '@main/store/reset'
import type { ImportRunner } from '@main/worker/runner'
import { registerBootHandler, registerLeaveGuardHandlers } from './app'
import { registerConsentHandlers, registerConsentReadHandler } from './consent'
import { registerDashboardHandlers } from './dashboard'
import { registerDatabaseHandlers } from './database'
import { registerDiagnosticsHandlers } from './diagnostics'
import { withDb, type Handle } from './guard'
import { registerImportHandlers } from './import'
import { registerLogHandler } from './log'
import { isTrustedSenderUrl, registerPingHandler } from './ping'
import { registerPricingHandlers } from './pricing'
import { registerProjectsHandlers } from './projects'
import { registerRecoveryHandlers } from './recovery'
import { registerRetentionHandlers } from './retention'
import { registerSessionsHandlers } from './sessions'
import { registerSourcesHandlers } from './sources'
import { registerTranscriptHandlers } from './transcript'

export function assertTrusted(event: IpcMainInvokeEvent, channel: string): void {
  const devOrigin = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
  const url = event.senderFrame?.url
  if (url === undefined || !isTrustedSenderUrl(url, devOrigin)) {
    getLogger('ipc').warn('ipc.refused', { channel: code(channel) })
    throw new Error('Untrusted IPC sender')
  }
}

export interface IpcDeps {
  settings: SettingsStore
  runner: ImportRunner
  /** Read-only connection used for dashboard queries. */
  readDb: Database.Database
  /** Write connection (retention deletes, session labels). */
  db: Database.Database
  dbPath: string
  /** The folders a sync reads. */
  getSources: () => string[]
  /** Holds back a close or quit while the session detail has unsaved edits. */
  unsavedGuard: UnsavedGuard
  /** True from the start of a database reset; database channels then reject. */
  isResetting: () => boolean
  /** Full reset (runner stop, close handles, delete, relaunch), built in main/index.ts. */
  reset: () => Promise<ResetResult>
  /** The pricing service, built once in the composition root. */
  pricingService: PricingService
}

/**
 * The only place a channel is registered. The sender check runs first on every channel, then the
 * optional parse, then the reset guard for channels that touch the database.
 */
function createHandle(isResetting: () => boolean): Handle {
  return (channel, options, handler) => {
    ipcMain.handle(channel, (event, raw: unknown) => {
      assertTrusted(event, channel)
      const run = (): ReturnType<typeof handler> =>
        handler(options.parse ? options.parse(raw) : (raw as never))
      const result = options.db ? withDb(isResetting, run)() : run()
      const after = options.after
      if (!after) return result
      if (result instanceof Promise) {
        return result.then((r: Parameters<typeof after>[0]) => {
          after(r)
          return r
        })
      }
      after(result as Parameters<typeof after>[0])
      return result
    })
  }
}

/** Handlers that must exist in every boot state (and need no database). */
function registerCommonIpc(
  handle: Handle,
  settings: SettingsStore,
  bootInfo: BootInfo,
  readDb: Database.Database | null
): void {
  registerPingHandler(handle)
  registerConsentReadHandler(handle, settings, getLogger('ipc'))
  registerLogHandler(handle, getLogger('renderer'))
  registerBootHandler(handle, bootInfo)
  registerDiagnosticsHandlers(
    handle,
    { logFolder: getLogDir(app.getPath('userData')), appVersion: app.getVersion(), readDb },
    (p) => shell.openPath(p)
  )
}

export interface RecoveryIpcDeps {
  settings: SettingsStore
  boot: Extract<BootResult, { kind: 'recovery' }>
  dbPath: string
}

/** Reduced IPC set for recovery state: nothing here touches the database. */
export function registerRecoveryIpc({ settings, boot, dbPath }: RecoveryIpcDeps): void {
  const log = getLogger('store')
  const handle = createHandle(() => false)
  registerCommonIpc(handle, settings, bootInfoFrom(boot), null)
  registerRecoveryHandlers(
    handle,
    boot.code,
    // No database handle is open in recovery state (boot closes them on failure).
    () =>
      resetDatabase({
        closeHandles: () => {},
        deleteFiles: () => deleteDatabaseFiles(dbPath),
        onDeleted: () => settings.clearAppliedHash(),
        relaunch: () => {
          app.relaunch()
          app.exit(0)
        },
        log: (event, c) => log.error(event, undefined, { code: code(c) })
      }),
    () => app.exit(0)
  )
}

async function showFolderDialog(): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow()
  const options = { properties: ['openDirectory' as const] }
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return r.canceled || r.filePaths.length === 0 ? null : (r.filePaths[0] ?? null)
}

/** The CSV save dialog, in Downloads. Reads dialog.showSaveDialog at call time (e2e replaces it). */
async function showSaveDialog(defaultFileName: string): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow()
  const options = {
    defaultPath: join(app.getPath('downloads'), defaultFileName),
    filters: [{ name: 'CSV', extensions: ['csv'] }]
  }
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  return r.canceled || !r.filePath ? null : r.filePath
}

/** The full channel set for a normal boot: one registrar per feature, each fed what it needs. */
export function registerIpc({
  settings,
  runner,
  readDb,
  db,
  dbPath,
  getSources,
  unsavedGuard,
  isResetting,
  reset,
  pricingService
}: IpcDeps): void {
  const log = getLogger('ipc')
  const handle = createHandle(isResetting)
  registerCommonIpc(handle, settings, { state: 'ok' }, readDb)
  registerConsentHandlers(handle, settings, runner, () => app.quit(), log)
  registerLeaveGuardHandlers(handle, unsavedGuard)
  registerImportHandlers(handle, runner, settings)
  registerDashboardHandlers(handle, { settings, readDb, pricing: pricingService })
  registerProjectsHandlers(handle, {
    settings,
    readDb,
    exportDeps: { showSaveDialog, writeFile: (path, data) => writeFile(path, data, 'utf8') }
  })
  registerSessionsHandlers(handle, { settings, readDb, db, getSources }, log)
  registerTranscriptHandlers(handle, {
    db: readDb,
    settings,
    sourceRoots: getSources,
    log: getLogger('transcript')
  })
  const sourcesDeps: SourcesDeps = {
    settings,
    homedir: homedir(),
    env: process.env,
    showFolderDialog
  }
  registerSourcesHandlers(handle, sourcesDeps, runner)
  registerRetentionHandlers(handle, { settings, runner, readDb, db, dbPath }, log)
  registerPricingHandlers(handle, { settings, service: pricingService, runner, readDb }, log)
  registerDatabaseHandlers(handle, reset, log)
}
