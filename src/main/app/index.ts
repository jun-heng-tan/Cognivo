// This is the MAIN PROCESS: the backend of the app. Electron runs this file once when the app starts.
// It has full access to files, the database and the operating system, but it cannot draw the UI.
// The UI lives in a separate "renderer" (a web page inside a window) and talks to this file through messages.

// `app` controls the app's lifecycle (start, quit). `BrowserWindow` creates windows.
// `session` controls network requests and permissions for the window.
import { app, BrowserWindow, session } from 'electron'
// Node.js built-in helpers for the home folder and for building file paths.
import { join, sep } from 'node:path'
import { resolveSourceRoot } from '@main/domains/sources'
// Type only (no code is loaded from this line): the type of a SQLite database connection.
import type Database from 'better-sqlite3'
// Our own modules: the import runner, the worker file location, message handlers, settings, logging, database.
import { createImportRunner, type ImportRunner } from '@main/worker/runner'
import importWorkerPath from '@main/worker/import-worker?modulePath'
import { registerIpc, registerRecoveryIpc } from '@main/ipc'
import { openDatabaseOrRecover } from './boot'
import { createSettingsStore, getSettingsPath } from '@main/domains/settings/settings-store'
import { getLogger, getLogSettings, codeOr } from '@main/logging/main-logger'
import { code, isCode } from '@shared/log-types'
import { getDefaultDbPath } from '@main/store/connection'
import { deleteDatabaseFiles, resetDatabase } from '@main/store/reset'
import { clearTranscripts } from '@main/domains/transcript/cache'
import { createQuitHandler } from './quit'
import { createUnsavedGuard } from './unsaved-guard'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { loadBundledPriceList, pricingHash } from '@main/domains/pricing'
import { createPricingService } from '@main/domains/pricing/service'
import { effectivePricing, type PricingOverrides } from '@shared/pricing'

// Dev/e2e only: never honoured in a packaged build.
// Lets developers and automated tests point the app at a different data folder.
if (!app.isPackaged && process.env['COGNIVO_USER_DATA_DIR']) {
  app.setPath('userData', process.env['COGNIVO_USER_DATA_DIR'])
}

// Write a log line saying the app has started, with its version number.
const log = getLogger('main')
log.info('app.start', { version: code(isCode(app.getVersion()) ? app.getVersion() : 'unknown') })

// Safety nets: if something throws and nobody catches it, log it instead of failing silently.
// An uncaught exception leaves the process in an unknown state, so after logging we shut down and exit.
// The log is written synchronously, so it is already on disk before the cleanup starts.
let crashing = false // set on the first crash so a second error during cleanup cannot loop
process.on('uncaughtException', (err) => {
  log.error('process.uncaught_exception', err)
  if (crashing) return app.exit(1) // already cleaning up: leave immediately
  crashing = true
  void (async () => {
    // Best effort, at most about 1 second in total. `runner` may still be undefined early in boot.
    try {
      await Promise.race([runner?.shutdown(1000), new Promise((r) => setTimeout(r, 1000))])
    } catch {
      // ignore: we are exiting anyway
    }
    // Close the database handles and clear them so 'before-quit' does not close them twice.
    try {
      readStore?.close()
    } catch {
      // ignore
    }
    readStore = undefined
    try {
      store?.close()
    } catch {
      // ignore
    }
    store = undefined
    app.exit(1)
  })()
})
process.on('unhandledRejection', (reason) => log.error('process.unhandled_rejection', reason))
// Electron runs some helper processes of its own. Log it if one of them crashes.
app.on('child-process-gone', (_e, d) =>
  log.error('child_process_gone', undefined, {
    type: code(codeOr(d.type)),
    reason: code(codeOr(d.reason)),
    exit_code: d.exitCode
  })
)

// Database connections. They are opened in app.whenReady() and closed when the app quits.
// `let` means the variable can be set later, and `undefined` means "not open yet".
let store: Database.Database | undefined // main connection: read/write, applies migrations
let runner: ImportRunner | undefined // controls the background import
let readStore: Database.Database | undefined // second connection: read only, used by the dashboard
let resetting = false // true from the start of a database delete; database channels then reject

// Packaged builds load the worker from the unpacked tree (see asarUnpack in electron-builder.yml).
// Electron packs the app into one archive file (app.asar). Some files must sit outside it to run,
// so this swaps the path to the unpacked copy.
const workerPath = importWorkerPath.replace('app.asar' + sep, 'app.asar.unpacked' + sep)

// The address of the live development server (used for hot reload while coding).
// It is undefined in a built app, which loads the files from disk instead.
const devUrl: string | undefined = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']

// Builds the Content Security Policy (CSP): a rule list that tells the window what it may load.
// Only our own files are allowed. The one exception is the dev server, and only in development.
function buildCsp(): string {
  const dev = devUrl !== undefined
  const wsOrigin = dev ? ` ws://${new URL(devUrl).host}` : ''
  return [
    "default-src 'self'", // by default, load things only from our own app
    // Dev only: the Vite React plugin injects an inline refresh preamble.
    dev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
    dev ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'",
    "img-src 'self' data:", // images from our app, or embedded in the file
    `connect-src 'self'${wsOrigin}`, // network calls only to our app (and the dev socket)
    "object-src 'none'", // no plug-ins
    "base-uri 'none'",
    "form-action 'none'" // forms cannot send data anywhere
  ].join('; ')
}

// Locks down what the window can do on the network and what it is allowed to ask for.
// `session.defaultSession` is the shared browser session that all windows use.
function hardenSession(): void {
  const ses = session.defaultSession
  const devOrigin = devUrl ? new URL(devUrl).origin : undefined

  // Deny every permission request (camera, microphone, location, notifications, and so on).
  ses.setPermissionRequestHandler((_wc, _perm, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)

  // Block every outgoing network request except local files and the dev server.
  ses.webRequest.onBeforeRequest((details, callback) => {
    let allow: boolean
    try {
      const url = new URL(details.url)
      allow =
        url.protocol === 'file:' || // files on this computer
        (devOrigin !== undefined &&
          (url.origin === devOrigin || // the dev server
            (url.protocol === 'ws:' && url.host === new URL(devOrigin).host))) // its live-reload socket
    } catch {
      allow = false // a URL we cannot read is blocked
    }
    callback({ cancel: !allow })
  })

  // Attach the CSP rules to every response the window receives.
  const csp = buildCsp()
  ses.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] }
    })
  })
}

// Holds back a close or quit while the session detail has unsaved edits; the page shows the leave dialog.
const unsavedGuard = createUnsavedGuard({
  request: (kind) =>
    BrowserWindow.getAllWindows()[0]?.webContents.send(IPC_CHANNELS.appLeaveRequested, kind),
  closeWindow: () => BrowserWindow.getAllWindows()[0]?.close(),
  quit: () => app.quit()
})

// Creates the app window and loads the UI into it.
// Called at startup, and again on macOS if the user clicks the dock icon with no window open.
function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false, // stay hidden until the page is ready (see 'ready-to-show' below)
    webPreferences: {
      // The preload script runs before the page and is the only bridge to this backend.
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true, // the page runs in a restricted sandbox
      contextIsolation: true, // the page and the preload script cannot touch each other's objects
      nodeIntegration: false, // the page cannot use Node.js (files, the OS) directly
      webSecurity: true // keep the browser's standard security checks on
    }
  })

  // If the window's page crashes, log it.
  win.webContents.on('render-process-gone', (_e, d) =>
    log.error('render_process_gone', undefined, { reason: code(codeOr(d.reason)) })
  )
  // Ask before closing with unsaved edits. A page that reloads or crashes has no edits left to keep.
  win.on('close', unsavedGuard.onWindowClose)
  win.webContents.on('did-start-loading', () => unsavedGuard.setUnsaved(false))
  win.webContents.on('render-process-gone', () => unsavedGuard.setUnsaved(false))
  // Show the window only once the page is drawn, so the user does not see a blank flash.
  win.once('ready-to-show', () => win.show())
  // Block pop-up windows.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // Stop the window from navigating to another page.
  win.webContents.on('will-navigate', (event) => event.preventDefault())

  // Load the UI: from the dev server while developing, or from the built file otherwise.
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Only one copy of the app may run at a time. If a second copy starts, it quits itself.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  const quit = createQuitHandler({
    shutdownRunner: (ms) => runner?.shutdown(ms) ?? Promise.resolve(),
    closeHandles: () => {
      readStore?.close()
      readStore = undefined
      store?.close()
      store = undefined
    },
    exit: (c) => app.exit(c),
    log: (event) => log.info(event)
  })

  // When a second copy is launched, bring the existing window to the front instead.
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  // Electron is ready. This is where the app actually starts: database, security, settings, import, window.
  void app.whenReady().then(() => {
    // Open the database (applies migrations). On failure we boot into a recovery state instead of dying.
    const dbPath = getDefaultDbPath(app.getPath('userData'))
    const boot = openDatabaseOrRecover(dbPath, getLogger('store'))
    hardenSession()
    // Settings are stored in a settings.json file (consent, price overrides, last sync time).
    const settings = createSettingsStore(
      getSettingsPath(app.getPath('userData')),
      getLogger('settings')
    )
    if (boot.kind === 'recovery') {
      // Reduced IPC set, no importer, no read connection. The window still opens.
      registerRecoveryIpc({ settings, boot, dbPath })
      createWindow()
      app.on('activate', () => {
        // Never reopen a window mid-quit: the database is already closed by then.
        if (!quit.isQuitting() && BrowserWindow.getAllWindows().length === 0) createWindow()
      })
      return
    }
    store = boot.store
    readStore = boot.readStore
    // Read folders come from settings (resolved per run); a dev override replaces them entirely.
    const devHistoryDir = !app.isPackaged ? process.env['COGNIVO_HISTORY_DIR'] : undefined
    const getSources = (): string[] =>
      devHistoryDir
        ? [devHistoryDir]
        : settings.getSources().map((s) => resolveSourceRoot(s.path).root)
    // The import never runs on the main thread: the runner spawns a worker_threads Worker.
    // (A worker is a helper that runs in parallel, so the window does not freeze.)
    const logSettings = getLogSettings()
    // Effective prices = bundled list + overrides. Overrides come from settings in a later subtask;
    // this function is the seam. Null when the list fails to load, so cost shows as unavailable.
    const getOverrides = (): PricingOverrides => settings.getPricingSettings().overrides
    const pricingLog = getLogger('import')
    const getPricing = (): {
      pricing: ReturnType<typeof effectivePricing>
      hash: string
    } | null => {
      const loaded = loadBundledPriceList()
      if (!loaded.ok) {
        pricingLog.error('pricing.load_failed', undefined, { reason: code('price_list_invalid') })
        return null
      }
      const pricing = effectivePricing(loaded.list, getOverrides())
      return { pricing, hash: pricingHash(pricing) }
    }
    runner = createImportRunner({
      getPricing,
      // Usage priced while no hash is recorded (first run, after a reset) sets it; otherwise the
      // banner decides. A recalculation writes the hash of the prices it applied.
      onPricedImport: (hash) => {
        if (settings.getPricingSettings().appliedHash === null) settings.setAppliedHash(hash)
      },
      onRecalculated: (hash, iso) => settings.setAppliedHash(hash, iso),
      dbPath,
      settings,
      getSources,
      getRetentionDays: () => settings.getRetention().days,
      isResetting: () => resetting,
      workerPath,
      log: getLogger('import'),
      logFilePath: logSettings.filePath,
      logLevel: logSettings.level
    })
    // Register the message handlers that the UI can call (see src/main/ipc/).
    const resetLog = getLogger('store')
    registerIpc({
      settings,
      pricingService: createPricingService(settings),
      runner,
      readDb: readStore,
      db: store,
      dbPath,
      getSources,
      unsavedGuard,
      isResetting: () => resetting,
      reset: () =>
        resetDatabase({
          runner,
          markResetting: () => {
            resetting = true
          },
          clearResetting: () => {
            resetting = false
          },
          closeHandles: () => {
            clearTranscripts()
            readStore?.close()
            readStore = undefined
            store?.close()
            store = undefined
          },
          deleteFiles: () => deleteDatabaseFiles(dbPath),
          onDeleted: () => settings.clearAppliedHash(),
          relaunch: () => {
            app.relaunch()
            app.exit(0)
          },
          log: (event, c) => resetLog.error(event, undefined, { code: code(c) })
        })
    })
    runner.start() // refuses unless consent is already granted
    createWindow()
    // On macOS, clicking the dock icon with no window open should show one again.
    app.on('activate', () => {
      // Never reopen a window mid-quit: the database is already closed by then.
      if (!quit.isQuitting() && BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  // Runs when the user asks to quit (⌘Q). Pauses the quit, stops the import, closes both
  // database connections, then exits the process (see quit.ts for why exit, not quit).
  // Unsaved edits on the session detail hold the quit back until the user chooses Discard and leave.
  app.on('before-quit', (event) => {
    if (!unsavedGuard.onBeforeQuit(event)) quit.onBeforeQuit(event)
  })

  // When all windows are closed: macOS apps usually keep running (the dock icon stays),
  // while on Windows and Linux closing the last window quits the app.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
