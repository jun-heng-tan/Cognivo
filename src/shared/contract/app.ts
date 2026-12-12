import type { PingRequest } from './app.schema'

export const appChannels = {
  ping: 'app:ping',
  appQuit: 'app:quit',
  appBoot: 'app:boot',
  recoveryReset: 'recovery:reset',
  recoveryQuit: 'recovery:quit',
  diagnosticsInfo: 'diagnostics:info',
  diagnosticsReveal: 'diagnostics:reveal',
  databaseDelete: 'database:delete',
  /** Renderer → main: whether the session detail has unsaved edits (guards window close and quit). */
  appSetUnsaved: 'app:set-unsaved',
  /** Main → renderer: a close or quit was held back because of unsaved edits. */
  appLeaveRequested: 'app:leave-requested',
  /** Renderer → main: the user chose "Discard and leave"; finish the held-back close or quit. */
  appLeaveConfirmed: 'app:leave-confirmed'
} as const

export type { PingRequest }

export interface PingResponse {
  message: string
  receivedAt: number
}

export type RecoveryCode = 'cannot_open' | 'migration_failed' | 'newer_version'

export interface DiagnosticsInfo {
  logFolder: string
  appVersion: string
  /** PRAGMA user_version, or null when the database is not open (recovery). */
  dbSchemaVersion: number | null
}

export type BootInfo =
  | { state: 'ok' }
  | { state: 'recovery'; code: RecoveryCode; userVersion?: number; appSchemaVersion?: number }

export type DatabaseDeleteResult =
  | { ok: true }
  | { ok: false; code: 'confirmation_required' | 'sync_still_running' | 'delete_failed' }

/** ok=false means main refused (wrong state); the renderer should do nothing. */
export interface RecoveryActionResult {
  ok: boolean
}

/** Why main held back a close or quit. */
export type LeaveKind = 'close' | 'quit'

export interface AppApi {
  ping: (request: PingRequest) => Promise<PingResponse>
  /** Quits the app. Main only allows it before consent has ever been given. */
  quit: () => Promise<RecoveryActionResult>
  boot: {
    get: () => Promise<BootInfo>
  }
  diagnostics: {
    info: () => Promise<DiagnosticsInfo>
    reveal: () => Promise<void>
  }
  recovery: {
    reset: () => Promise<RecoveryActionResult>
    quit: () => Promise<RecoveryActionResult>
  }
  database: {
    delete: (confirm: string) => Promise<DatabaseDeleteResult>
  }
  leaveGuard: {
    /** Tells main whether a close or quit must be held back. */
    setUnsaved: (unsaved: boolean) => Promise<void>
    /** Finishes the close or quit main held back. */
    confirm: () => Promise<void>
    /** Called when main holds back a close or quit. Returns an unsubscribe function. */
    onLeaveRequested: (listener: (kind: LeaveKind) => void) => () => void
  }
}
