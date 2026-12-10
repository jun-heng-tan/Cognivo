import type Database from 'better-sqlite3'
import type { DiagnosticsInfo } from '../../shared/ipc-contract'

export interface DiagnosticsDeps {
  logFolder: string
  appVersion: string
  /** Null in recovery state (no database handle). */
  readDb: Database.Database | null
}

/** Pure: no Electron imports. */
export function handleDiagnosticsInfo({
  logFolder,
  appVersion,
  readDb
}: DiagnosticsDeps): DiagnosticsInfo {
  let dbSchemaVersion: number | null = null
  if (readDb) {
    const v = readDb.pragma('user_version', { simple: true })
    dbSchemaVersion = typeof v === 'number' ? v : null
  }
  return { logFolder, appVersion, dbSchemaVersion }
}

/** Takes no renderer input: the folder is resolved in main. */
export async function handleDiagnosticsReveal(
  logFolder: string,
  openPath: (path: string) => Promise<string>
): Promise<void> {
  // shell.openPath resolves to an error string, empty on success. Never forward it.
  await openPath(logFolder)
}
