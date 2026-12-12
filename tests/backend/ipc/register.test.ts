import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '@shared/ipc-contract'

type Listener = (event: unknown, input?: unknown) => unknown
const handlers = new Map<string, Listener>()
const registrations: string[] = []

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => '/tmp/cognivo-test',
    getVersion: () => '0.0.0',
    quit: vi.fn(),
    exit: vi.fn(),
    relaunch: vi.fn()
  },
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
  shell: { openPath: vi.fn() },
  ipcMain: {
    handle: (channel: string, listener: Listener) => {
      registrations.push(channel)
      handlers.set(channel, listener)
    }
  }
}))

const quietLog = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
vi.mock('@main/logging/main-logger', () => ({
  getLogger: () => quietLog,
  getLogSettings: () => ({ level: 'info' })
}))

const { registerIpc, registerRecoveryIpc } = await import('@main/ipc')

const trusted = { senderFrame: { url: 'file:///app/index.html' } }
const untrusted = { senderFrame: { url: 'https://example.com/' } }

/** Registered only in recovery state, where no database is open. */
const RECOVERY_ONLY: string[] = [IPC_CHANNELS.recoveryReset, IPC_CHANNELS.recoveryQuit]
/** Pushed from main to the renderer (webContents.send), so nothing is registered for it. */
const PUSH_ONLY: string[] = [IPC_CHANNELS.appLeaveRequested]
const NORMAL_CHANNELS = Object.values(IPC_CHANNELS).filter(
  (c) => !RECOVERY_ONLY.includes(c) && !PUSH_ONLY.includes(c)
)

/** Channels that touch a database handle and so reject while a reset is running. */
const DB_CHANNELS = [
  IPC_CHANNELS.diagnosticsInfo,
  IPC_CHANNELS.importStart,
  IPC_CHANNELS.dashboardGet,
  IPC_CHANNELS.projectsList,
  IPC_CHANNELS.projectsDetail,
  IPC_CHANNELS.projectsExport,
  IPC_CHANNELS.sessionsList,
  IPC_CHANNELS.sessionsGet,
  IPC_CHANNELS.sessionsCalls,
  IPC_CHANNELS.sessionsTurnFigures,
  IPC_CHANNELS.sessionsSubagentDescriptions,
  IPC_CHANNELS.transcriptTurns,
  IPC_CHANNELS.transcriptTurn,
  IPC_CHANNELS.transcriptFind,
  IPC_CHANNELS.sessionsUpdate,
  IPC_CHANNELS.sessionsBulkUpdate,
  IPC_CHANNELS.labelsList,
  IPC_CHANNELS.labelsAdd,
  IPC_CHANNELS.labelsRename,
  IPC_CHANNELS.labelsDelete,
  IPC_CHANNELS.sourcesCompleteSetup,
  IPC_CHANNELS.dataSummary,
  IPC_CHANNELS.retentionPreview,
  IPC_CHANNELS.retentionSave,
  IPC_CHANNELS.pricingGet,
  IPC_CHANNELS.pricingSetRates,
  IPC_CHANNELS.pricingRecalculate
]

const settings = {
  getConsentState: () => ({ status: 'not_granted', grantedAt: null }),
  getSources: () => [],
  getRetention: () => ({ days: null }),
  getPricingSettings: () => ({ overrides: {}, appliedHash: null, lastRecalculatedAt: null })
}

function registerAll(isResetting: () => boolean): void {
  registerIpc({
    settings: settings as never,
    runner: {} as never,
    readDb: {} as never,
    db: {} as never,
    dbPath: '/tmp/cognivo-test/app.db',
    getSources: () => [],
    unsavedGuard: {} as never,
    isResetting,
    pricingService: {} as never,
    reset: async () => ({ ok: true }) as never
  })
}

const call = async (channel: string, event: unknown): Promise<unknown> => {
  const listener = handlers.get(channel)
  if (!listener) throw new Error(`not registered: ${channel}`)
  return listener(event, undefined)
}

const messageOf = async (channel: string, event: unknown): Promise<string | null> => {
  try {
    await call(channel, event)
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

beforeEach(() => {
  handlers.clear()
  registrations.length = 0
})

describe('registerIpc', () => {
  it('registers every normal-boot contract channel exactly once', () => {
    registerAll(() => false)
    expect([...registrations].sort()).toEqual([...NORMAL_CHANNELS].sort())
  })

  it('refuses an untrusted sender on every channel before running anything', async () => {
    registerAll(() => false)
    for (const channel of NORMAL_CHANNELS) {
      expect(await messageOf(channel, untrusted), channel).toBe('Untrusted IPC sender')
    }
    for (const channel of NORMAL_CHANNELS) {
      expect(await messageOf(channel, {}), `${channel} without a frame`).toBe(
        'Untrusted IPC sender'
      )
    }
  })

  it('rejects during a reset on database channels only', async () => {
    registerAll(() => true)
    const rejected: string[] = []
    for (const channel of NORMAL_CHANNELS) {
      if ((await messageOf(channel, trusted)) === 'database_unavailable') rejected.push(channel)
    }
    expect(rejected.sort()).toEqual([...DB_CHANNELS].sort())
  })
})

describe('registerRecoveryIpc', () => {
  it('refuses an untrusted sender on the recovery channels too', async () => {
    registerRecoveryIpc({
      settings: settings as never,
      boot: { kind: 'recovery', code: 'newer_version' } as never,
      dbPath: '/tmp/cognivo-test/app.db'
    })
    expect(registrations).toEqual(expect.arrayContaining(RECOVERY_ONLY))
    for (const channel of registrations) {
      expect(await messageOf(channel, untrusted), channel).toBe('Untrusted IPC sender')
    }
  })
})
