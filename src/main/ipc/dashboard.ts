import type Database from 'better-sqlite3'
import type { DashboardResult } from '@shared/ipc-contract'
import { getDashboardData, parseDashboardRequest } from '@main/domains/dashboard/dashboard'
import type { PricingService } from '@main/domains/pricing/service'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { hasMessages } from '@main/store/repositories/api-messages'

/**
 * Refuses unless consent is granted (typed result, not a throw). Validates the untrusted
 * request and aggregates on the read connection. Still throws on a bad range. Adds whether
 * stored costs are out of date with the current prices, so the Overview can say so.
 */
export function handleDashboardGet(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore,
  pricing: Pick<PricingService, 'costState'>
): DashboardResult {
  if (settings.getConsentState().status !== 'granted') return { ok: false, error: 'no_consent' }
  const selection = parseDashboardRequest(input)
  if (selection === null) throw new Error('Invalid dashboard range')
  const data = getDashboardData(db, selection)
  return { ok: true, data: { ...data, costsStale: pricing.costState(hasMessages(db)) === 'stale' } }
}
