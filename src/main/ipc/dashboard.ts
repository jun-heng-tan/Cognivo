import type Database from 'better-sqlite3'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { getDashboard } from '@main/domains/dashboard'
import type { PricingService } from '@main/domains/pricing'
import type { SettingsStore } from '@main/domains/settings'
import type { Handle } from './guard'

export interface DashboardIpcDeps {
  settings: SettingsStore
  readDb: Database.Database
  pricing: Pick<PricingService, 'costState'>
}

export function registerDashboardHandlers(handle: Handle, deps: DashboardIpcDeps): void {
  handle(IPC_CHANNELS.dashboardGet, { db: true }, (input: unknown) =>
    getDashboard(input, deps.readDb, deps.settings, deps.pricing)
  )
}
