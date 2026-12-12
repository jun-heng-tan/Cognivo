import type Database from 'better-sqlite3'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { getProjectDetail } from '@main/domains/projects/detail'
import { getProjectList } from '@main/domains/projects/list'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import type { Handle } from './guard'

export interface ProjectsIpcDeps {
  settings: SettingsStore
  /** Read-only connection. */
  readDb: Database.Database
}

/** The Projects page channels. Consent is checked in the domain before the input is parsed. */
export function registerProjectsHandlers(handle: Handle, deps: ProjectsIpcDeps): void {
  handle(IPC_CHANNELS.projectsList, { db: true }, (input: unknown) =>
    getProjectList(input, deps.readDb, deps.settings)
  )
  handle(IPC_CHANNELS.projectsDetail, { db: true }, (input: unknown) =>
    getProjectDetail(input, deps.readDb, deps.settings)
  )
}
