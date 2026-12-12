import { IPC_CHANNELS } from '@shared/ipc-contract'
import { handleRecoveryQuit, handleRecoveryReset } from '@main/app/recovery'
import type { RecoveryCode } from '@shared/ipc-contract'
import type { Handle } from './guard'

/** Recovery-state channels. `reset` and `exit` are injected so this file needs no Electron import. */
export function registerRecoveryHandlers(
  handle: Handle,
  recoveryCode: RecoveryCode | undefined,
  reset: () => Promise<{ ok: boolean }>,
  exit: () => void
): void {
  handle(IPC_CHANNELS.recoveryReset, { db: false }, () => handleRecoveryReset(recoveryCode, reset))
  handle(IPC_CHANNELS.recoveryQuit, { db: false }, () => handleRecoveryQuit(recoveryCode, exit))
}
