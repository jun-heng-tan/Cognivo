import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { setUnsavedSchema } from '@shared/contract/app.schema'
import { IPC_CHANNELS, type BootInfo } from '@shared/ipc-contract'
import { handleAppQuit, handleConsentGet, handleConsentGrant, handleConsentRevoke } from './consent'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { handleImportStart, handleImportStatus } from './import'
import type { ImportRunner } from '@main/worker/runner'
import type Database from 'better-sqlite3'
import { handleDashboardGet } from './dashboard'
import { handleDiagnosticsInfo, handleDiagnosticsReveal } from './diagnostics'
import { getLogDir } from '@main/logging/logger'
import { handleLogWrite } from './log'
import { getLogger } from '@main/logging/main-logger'
import { code } from '@shared/log-types'
import { bootInfoFrom, handleRecoveryQuit, handleRecoveryReset } from './recovery'
import type { BootResult } from '@main/app/boot'
import { deleteDatabaseFiles, resetDatabase, type ResetResult } from '@main/store/reset'
import { parseInput, withDb } from './guard'
import { handleDatabaseDelete } from './database'
import { homedir } from 'node:os'
import {
  handleSourcesAdd,
  handleSourcesBrowse,
  handleSourcesCompleteSetup,
  handleSourcesDefault,
  handleSourcesList,
  handleSourcesRemove,
  type SourcesDeps
} from './sources'
import {
  handleDataSummary,
  handleRetentionGet,
  handleRetentionPreview,
  handleRetentionSave
} from './retention'
import {
  handlePricingGet,
  handlePricingRecalculate,
  handlePricingResetAll,
  handlePricingResetModel,
  handlePricingSetRates
} from './pricing'
import { createPricingService } from '@main/domains/pricing/service'
import { handlePing, isTrustedSenderUrl } from './ping'
import { handleLabelsAdd, handleLabelsDelete, handleLabelsList, handleLabelsRename } from './labels'
import {
  handleSessionsBulkUpdate,
  handleSessionsGet,
  handleSessionsList,
  handleSessionsUpdate,
  handleSubagentDescriptions,
  handleSessionsCalls,
  handleSessionsTurnFigures
} from './sessions'
import { handleTranscriptFind, handleTranscriptTurn, handleTranscriptTurns } from './transcript'
import { clearTranscripts } from '@main/domains/transcript/cache'
import type { UnsavedGuard } from '@main/app/unsaved-guard'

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
}

/** Handlers that must exist in every boot state (and need no database). */
function registerCommonIpc(
  settings: SettingsStore,
  bootInfo: BootInfo,
  readDb: Database.Database | null,
  isResetting: () => boolean = () => false
): void {
  const log = getLogger('ipc')
  const rendererLog = getLogger('renderer')
  ipcMain.handle(IPC_CHANNELS.ping, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.ping)
    return handlePing(input)
  })
  ipcMain.handle(IPC_CHANNELS.consentGet, (event) => {
    assertTrusted(event, IPC_CHANNELS.consentGet)
    const state = handleConsentGet(settings)
    log.info('consent.get', { status: code(state.status) })
    return state
  })
  ipcMain.handle(IPC_CHANNELS.logWrite, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.logWrite)
    handleLogWrite(input, rendererLog)
  })
  ipcMain.handle(IPC_CHANNELS.appBoot, (event) => {
    assertTrusted(event, IPC_CHANNELS.appBoot)
    return bootInfo
  })
  const logFolder = getLogDir(app.getPath('userData'))
  ipcMain.handle(IPC_CHANNELS.diagnosticsInfo, (event) => {
    assertTrusted(event, IPC_CHANNELS.diagnosticsInfo)
    return withDb(isResetting, () =>
      handleDiagnosticsInfo({ logFolder, appVersion: app.getVersion(), readDb })
    )()
  })
  ipcMain.handle(IPC_CHANNELS.diagnosticsReveal, (event) => {
    assertTrusted(event, IPC_CHANNELS.diagnosticsReveal)
    return handleDiagnosticsReveal(logFolder, (p) => shell.openPath(p))
  })
}

export interface RecoveryIpcDeps {
  settings: SettingsStore
  boot: Extract<BootResult, { kind: 'recovery' }>
  dbPath: string
}

/** Reduced IPC set for recovery state: nothing here touches the database. */
export function registerRecoveryIpc({ settings, boot, dbPath }: RecoveryIpcDeps): void {
  const log = getLogger('store')
  registerCommonIpc(settings, bootInfoFrom(boot), null)
  ipcMain.handle(IPC_CHANNELS.recoveryReset, (event) => {
    assertTrusted(event, IPC_CHANNELS.recoveryReset)
    // No database handle is open in recovery state (boot closes them on failure).
    return handleRecoveryReset(boot.code, () =>
      resetDatabase({
        closeHandles: () => {},
        deleteFiles: () => deleteDatabaseFiles(dbPath),
        onDeleted: () => settings.clearAppliedHash(),
        relaunch: () => {
          app.relaunch()
          app.exit(0)
        },
        log: (event, c) => log.error(event, undefined, { code: code(c) })
      })
    )
  })
  ipcMain.handle(IPC_CHANNELS.recoveryQuit, (event) => {
    assertTrusted(event, IPC_CHANNELS.recoveryQuit)
    return handleRecoveryQuit(boot.code, () => app.exit(0))
  })
}

export function registerIpc({
  settings,
  runner,
  readDb,
  db,
  dbPath,
  getSources,
  unsavedGuard,
  isResetting,
  reset
}: IpcDeps): void {
  const log = getLogger('ipc')
  registerCommonIpc(settings, { state: 'ok' }, readDb, isResetting)
  ipcMain.handle(IPC_CHANNELS.consentGrant, (event) => {
    assertTrusted(event, IPC_CHANNELS.consentGrant)
    const state = handleConsentGrant(settings)
    log.info('consent.grant', { status: code(state.status) })
    return state
  })
  ipcMain.handle(IPC_CHANNELS.appQuit, (event) => {
    assertTrusted(event, IPC_CHANNELS.appQuit)
    return handleAppQuit(settings, () => app.quit())
  })
  ipcMain.handle(IPC_CHANNELS.consentRevoke, (event) => {
    assertTrusted(event, IPC_CHANNELS.consentRevoke)
    const state = handleConsentRevoke(settings, runner)
    clearTranscripts() // message text must not stay in memory once consent is withdrawn
    log.info('consent.revoke', { status: code(state.status) })
    return state
  })
  ipcMain.handle(IPC_CHANNELS.importStatus, (event) => {
    assertTrusted(event, IPC_CHANNELS.importStatus)
    return handleImportStatus(runner, settings)
  })
  ipcMain.handle(IPC_CHANNELS.importStart, (event) => {
    assertTrusted(event, IPC_CHANNELS.importStart)
    return withDb(isResetting, () => handleImportStart(runner))()
  })
  const pricingService = createPricingService(settings)
  ipcMain.handle(IPC_CHANNELS.dashboardGet, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.dashboardGet)
    return withDb(isResetting, () => handleDashboardGet(input, readDb, settings, pricingService))()
  })
  ipcMain.handle(IPC_CHANNELS.sessionsList, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sessionsList)
    return withDb(isResetting, () => handleSessionsList(input, readDb, settings))()
  })
  ipcMain.handle(IPC_CHANNELS.sessionsGet, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sessionsGet)
    return withDb(isResetting, () => handleSessionsGet(input, readDb, settings))()
  })
  ipcMain.handle(IPC_CHANNELS.sessionsCalls, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sessionsCalls)
    return withDb(isResetting, () => handleSessionsCalls(input, readDb, settings))()
  })
  ipcMain.handle(IPC_CHANNELS.sessionsTurnFigures, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sessionsTurnFigures)
    return withDb(isResetting, () => handleSessionsTurnFigures(input, readDb, settings))()
  })
  ipcMain.handle(IPC_CHANNELS.sessionsSubagentDescriptions, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sessionsSubagentDescriptions)
    return withDb(isResetting, () =>
      handleSubagentDescriptions(input, readDb, settings, getSources)
    )()
  })
  const transcriptDeps = {
    db: readDb,
    settings,
    sourceRoots: getSources,
    log: getLogger('transcript')
  }
  ipcMain.handle(IPC_CHANNELS.transcriptTurns, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.transcriptTurns)
    return withDb(isResetting, () => handleTranscriptTurns(input, transcriptDeps))()
  })
  ipcMain.handle(IPC_CHANNELS.transcriptTurn, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.transcriptTurn)
    return withDb(isResetting, () => handleTranscriptTurn(input, transcriptDeps))()
  })
  ipcMain.handle(IPC_CHANNELS.transcriptFind, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.transcriptFind)
    return withDb(isResetting, () => handleTranscriptFind(input, transcriptDeps))()
  })
  ipcMain.handle(IPC_CHANNELS.sessionsUpdate, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sessionsUpdate)
    const result = withDb(isResetting, () => handleSessionsUpdate(input, db, settings))()
    log.info('sessions.update', {
      ok: result.ok,
      ...(result.ok ? {} : { code: code(result.error) })
    })
    return result
  })
  ipcMain.handle(IPC_CHANNELS.labelsList, (event) => {
    assertTrusted(event, IPC_CHANNELS.labelsList)
    return withDb(isResetting, () => handleLabelsList(readDb, settings))()
  })
  const labelMutation = <R extends { ok: true } | { ok: false; error: string }>(
    channel: string,
    event: string,
    handler: (input: unknown) => R
  ): void => {
    ipcMain.handle(channel, (e, input: unknown) => {
      assertTrusted(e, channel)
      const result = withDb(isResetting, () => handler(input))()
      log.info(event, { ok: result.ok, ...(result.ok ? {} : { code: code(result.error) }) })
      return result
    })
  }
  labelMutation(IPC_CHANNELS.sessionsBulkUpdate, 'sessions.bulk_update', (i) =>
    handleSessionsBulkUpdate(i, db, settings)
  )
  labelMutation(IPC_CHANNELS.labelsAdd, 'labels.add', (i) => handleLabelsAdd(i, db, settings))
  labelMutation(IPC_CHANNELS.labelsRename, 'labels.rename', (i) =>
    handleLabelsRename(i, db, settings)
  )
  labelMutation(IPC_CHANNELS.labelsDelete, 'labels.delete', (i) =>
    handleLabelsDelete(i, db, settings)
  )
  ipcMain.handle(IPC_CHANNELS.appSetUnsaved, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.appSetUnsaved)
    unsavedGuard.setUnsaved(parseInput(setUnsavedSchema, input) === true)
  })
  ipcMain.handle(IPC_CHANNELS.appLeaveConfirmed, (event) => {
    assertTrusted(event, IPC_CHANNELS.appLeaveConfirmed)
    unsavedGuard.confirm()
  })
  const sourcesDeps: SourcesDeps = {
    settings,
    homedir: homedir(),
    env: process.env,
    showFolderDialog: async () => {
      const win = BrowserWindow.getFocusedWindow()
      const options = { properties: ['openDirectory' as const] }
      const r = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
      return r.canceled || r.filePaths.length === 0 ? null : (r.filePaths[0] ?? null)
    }
  }
  ipcMain.handle(IPC_CHANNELS.sourcesDefault, (event) => {
    assertTrusted(event, IPC_CHANNELS.sourcesDefault)
    return handleSourcesDefault(sourcesDeps)
  })
  ipcMain.handle(IPC_CHANNELS.sourcesList, (event) => {
    assertTrusted(event, IPC_CHANNELS.sourcesList)
    return handleSourcesList(sourcesDeps)
  })
  ipcMain.handle(IPC_CHANNELS.sourcesBrowse, (event) => {
    assertTrusted(event, IPC_CHANNELS.sourcesBrowse)
    return handleSourcesBrowse(sourcesDeps)
  })
  ipcMain.handle(IPC_CHANNELS.sourcesAdd, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sourcesAdd)
    return handleSourcesAdd(input, sourcesDeps)
  })
  ipcMain.handle(IPC_CHANNELS.sourcesRemove, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sourcesRemove)
    return handleSourcesRemove(input, sourcesDeps)
  })
  ipcMain.handle(IPC_CHANNELS.sourcesCompleteSetup, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sourcesCompleteSetup)
    return withDb(isResetting, () => handleSourcesCompleteSetup(input, sourcesDeps, runner))()
  })
  const retentionDeps = { settings, runner, readDb, db }
  ipcMain.handle(IPC_CHANNELS.dataSummary, (event) => {
    assertTrusted(event, IPC_CHANNELS.dataSummary)
    return withDb(isResetting, () => handleDataSummary(settings, readDb, dbPath))()
  })
  ipcMain.handle(IPC_CHANNELS.retentionGet, (event) => {
    assertTrusted(event, IPC_CHANNELS.retentionGet)
    return handleRetentionGet(settings)
  })
  ipcMain.handle(IPC_CHANNELS.retentionPreview, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.retentionPreview)
    return withDb(isResetting, () => handleRetentionPreview(input, retentionDeps))()
  })
  ipcMain.handle(IPC_CHANNELS.retentionSave, async (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.retentionSave)
    const result = await withDb(isResetting, () => handleRetentionSave(input, retentionDeps))()
    clearTranscripts() // retention may have removed sessions, so what is held for them goes too
    log.info('retention.save', {
      ok: result.ok,
      ...(result.ok ? { sessionsDeleted: result.sessionsDeleted } : { code: code(result.code) })
    })
    return result
  })
  const pricingDeps = { settings, service: pricingService, runner, readDb }
  ipcMain.handle(IPC_CHANNELS.pricingGet, (event) => {
    assertTrusted(event, IPC_CHANNELS.pricingGet)
    return withDb(isResetting, () => handlePricingGet(pricingDeps))()
  })
  ipcMain.handle(IPC_CHANNELS.pricingSetRates, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.pricingSetRates)
    return withDb(isResetting, () => handlePricingSetRates(input, pricingDeps))()
  })
  ipcMain.handle(IPC_CHANNELS.pricingResetModel, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.pricingResetModel)
    return handlePricingResetModel(input, pricingDeps)
  })
  ipcMain.handle(IPC_CHANNELS.pricingResetAll, (event) => {
    assertTrusted(event, IPC_CHANNELS.pricingResetAll)
    return handlePricingResetAll(pricingDeps)
  })
  ipcMain.handle(IPC_CHANNELS.pricingRecalculate, (event) => {
    assertTrusted(event, IPC_CHANNELS.pricingRecalculate)
    const result = withDb(isResetting, () => handlePricingRecalculate(pricingDeps))()
    log.info(
      'pricing.recalculate',
      result.ok ? { ok: true } : { ok: false, code: code(result.code) }
    )
    return result
  })
  ipcMain.handle(IPC_CHANNELS.databaseDelete, async (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.databaseDelete)
    const result = await handleDatabaseDelete(input, reset)
    log.info('database.delete', result.ok ? { ok: true } : { ok: false, code: code(result.code) })
    return result
  })
}
