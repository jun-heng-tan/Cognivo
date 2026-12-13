import type Database from 'better-sqlite3'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import {
  getProjectDetail,
  exportProjects,
  type ProjectExportDeps,
  getProjectList
} from '@main/domains/projects'
import type { SettingsStore } from '@main/domains/settings'
import type { Handle } from './guard'

export interface ProjectsIpcDeps {
  settings: SettingsStore
  /** Read-only connection. */
  readDb: Database.Database
  /** The save dialog and the file write for the CSV export, injected so the handler stays testable. */
  exportDeps: ProjectExportDeps
}

/** The Projects page channels. Consent is checked in the domain before the input is parsed. */
export function registerProjectsHandlers(handle: Handle, deps: ProjectsIpcDeps): void {
  handle(IPC_CHANNELS.projectsList, { db: true }, (input: unknown) =>
    getProjectList(input, deps.readDb, deps.settings)
  )
  handle(IPC_CHANNELS.projectsDetail, { db: true }, (input: unknown) =>
    getProjectDetail(input, deps.readDb, deps.settings)
  )
  // Every database read happens before the dialog's first await, so the reset guard covers it.
  handle(IPC_CHANNELS.projectsExport, { db: true }, (input: unknown) =>
    exportProjects(input, deps.readDb, deps.settings, deps.exportDeps)
  )
}
