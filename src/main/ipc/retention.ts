import { IPC_CHANNELS } from '@shared/ipc-contract'
import { code } from '@shared/log-types'
import type { ScopedLogger } from '@main/logging/logger'
import {
  getRetentionSetting,
  previewRetentionChange,
  saveRetentionChange,
  summarizeStoredData,
  type RetentionDeps
} from '@main/domains/retention/operations'
import { clearTranscripts } from '@main/domains/transcript/cache'
import type { Handle } from './guard'

export function registerRetentionHandlers(
  handle: Handle,
  deps: Omit<RetentionDeps, 'onDataRemoved'> & { dbPath: string },
  log: ScopedLogger
): void {
  handle(IPC_CHANNELS.dataSummary, { db: true }, () =>
    summarizeStoredData(deps.settings, deps.readDb, deps.dbPath)
  )
  handle(IPC_CHANNELS.retentionGet, { db: false }, () => getRetentionSetting(deps.settings))
  handle(IPC_CHANNELS.retentionPreview, { db: true }, (input: unknown) =>
    previewRetentionChange(input, deps)
  )
  handle(
    IPC_CHANNELS.retentionSave,
    {
      db: true,
      after: (result) =>
        log.info(
          'retention.save',
          result.ok
            ? { ok: true, sessionsDeleted: result.sessionsDeleted }
            : { ok: false, code: code(result.code) }
        )
    },
    (input: unknown) => saveRetentionChange(input, { ...deps, onDataRemoved: clearTranscripts })
  )
}
