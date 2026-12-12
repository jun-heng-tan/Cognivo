import {
  pricingResetModelRequestSchema,
  pricingSetRatesRequestSchema
} from '@shared/contract/pricing.schema'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { code } from '@shared/log-types'
import type { ScopedLogger } from '@main/logging/logger'
import {
  getPricing,
  recalculatePricing,
  resetAllPricing,
  resetPricingModel,
  setPricingRates,
  type PricingDeps
} from '@main/domains/pricing/operations'
import { parseInput, type Handle } from './guard'

export function registerPricingHandlers(
  handle: Handle,
  deps: PricingDeps,
  log: ScopedLogger
): void {
  handle(IPC_CHANNELS.pricingGet, { db: true }, () => getPricing(deps))
  handle(
    IPC_CHANNELS.pricingSetRates,
    {
      db: true,
      parse: (input) =>
        parseInput(pricingSetRatesRequestSchema, input) ?? {
          modelId: undefined,
          rates: undefined
        }
    },
    (request) => setPricingRates(request, deps)
  )
  handle(
    IPC_CHANNELS.pricingResetModel,
    { db: false, parse: (input) => parseInput(pricingResetModelRequestSchema, input) },
    (request) => resetPricingModel(request, deps)
  )
  handle(IPC_CHANNELS.pricingResetAll, { db: false }, () => resetAllPricing(deps))
  handle(
    IPC_CHANNELS.pricingRecalculate,
    {
      db: true,
      after: (result) =>
        log.info(
          'pricing.recalculate',
          result.ok ? { ok: true } : { ok: false, code: code(result.code) }
        )
    },
    () => recalculatePricing(deps)
  )
}
