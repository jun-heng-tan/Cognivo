import type { ImportRunStatus } from '@shared/ipc-contract'
import type { SettingsStore } from '@main/domains/settings/settings-store'

/** What the runner reports; the settings flag is added on top by `getImportStatus`. */
export type RunnerStatus = Omit<ImportRunStatus, 'sourcesChangedSinceSync'>

/** The runner's state plus whether sources changed since the last sync (the "Sync now" prompt). */
export function getImportStatus(
  runner: { status: () => RunnerStatus },
  settings: SettingsStore
): ImportRunStatus {
  return {
    ...runner.status(),
    sourcesChangedSinceSync: settings.getSourcesChangedSinceSync()
  }
}
