import { IPC_CHANNELS } from '@shared/ipc-contract'
import {
  getDiagnosticsInfo,
  revealLogFolder,
  type DiagnosticsDeps
} from '@main/domains/diagnostics'
import type { Handle } from './guard'

/** `openPath` is injected (shell.openPath in production) so this file needs no Electron import. */
export function registerDiagnosticsHandlers(
  handle: Handle,
  deps: DiagnosticsDeps,
  openPath: (path: string) => Promise<string>
): void {
  handle(IPC_CHANNELS.diagnosticsInfo, { db: true }, () => getDiagnosticsInfo(deps))
  handle(IPC_CHANNELS.diagnosticsReveal, { db: false }, () =>
    revealLogFolder(deps.logFolder, openPath)
  )
}
