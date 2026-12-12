import type { ImportRunStatus, ImportStartResult } from '@shared/ipc-contract'
import type { ImportRunner } from '@main/worker/runner'
import type { SettingsStore } from '@main/domains/settings/settings-store'

export function handleImportStatus(runner: ImportRunner, settings: SettingsStore): ImportRunStatus {
  return {
    ...runner.status(),
    sourcesChangedSinceSync: settings.getSourcesChangedSinceSync()
  }
}

export function handleImportStart(runner: ImportRunner): ImportStartResult {
  return runner.start()
}
