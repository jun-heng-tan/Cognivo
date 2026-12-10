import type { ImportRunStatus, ImportStartResult } from '../../shared/ipc-contract'
import type { ImportRunner } from '../import-runner'
import type { SettingsStore } from '../settings/settings-store'

export function handleImportStatus(runner: ImportRunner, settings: SettingsStore): ImportRunStatus {
  return {
    ...runner.status(),
    sourcesChangedSinceSync: settings.getSourcesChangedSinceSync()
  }
}

export function handleImportStart(runner: ImportRunner): ImportStartResult {
  return runner.start()
}
