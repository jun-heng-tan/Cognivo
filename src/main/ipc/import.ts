import type { ImportStartResult } from '@shared/ipc-contract'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { getImportStatus } from '@main/domains/importer/status'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import type { ImportRunner } from '@main/worker/runner'
import type { Handle } from './guard'

export function registerImportHandlers(
  handle: Handle,
  runner: Pick<ImportRunner, 'status' | 'start'>,
  settings: SettingsStore
): void {
  handle(IPC_CHANNELS.importStatus, { db: false }, () => getImportStatus(runner, settings))
  handle(IPC_CHANNELS.importStart, { db: true }, (): ImportStartResult => runner.start())
}
