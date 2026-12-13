import type Database from 'better-sqlite3'
import type { DiagnosticsInfo } from '@shared/ipc-contract'
import { readSchemaVersion } from '@main/store/schema-version'

export interface DiagnosticsDeps {
  logFolder: string
  appVersion: string
  /** Null in recovery state (no database handle). */
  readDb: Database.Database | null
}

export function getDiagnosticsInfo({
  logFolder,
  appVersion,
  readDb
}: DiagnosticsDeps): DiagnosticsInfo {
  return { logFolder, appVersion, dbSchemaVersion: readDb ? readSchemaVersion(readDb) : null }
}

/** Takes no renderer input: the folder is resolved in main. */
export async function revealLogFolder(
  logFolder: string,
  openPath: (path: string) => Promise<string>
): Promise<void> {
  // shell.openPath resolves to an error string, empty on success. Never forward it.
  await openPath(logFolder)
}
