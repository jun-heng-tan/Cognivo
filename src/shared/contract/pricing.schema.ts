import { z } from 'zod'

/**
 * The envelope only. A malformed envelope parses to empty fields, so the service answers with its coded
 * errors (`unknown_model`). The per-field rules (`invalid_number`, `negative`, `too_many_decimals`,
 * `required`, `unknown_field`) depend on whether the model is bundled, so they stay in the service.
 */
export const pricingSetRatesRequestSchema = z
  .object({ modelId: z.unknown(), rates: z.unknown() })
  .catch({ modelId: undefined, rates: undefined })

export const pricingResetModelRequestSchema = z.object({ modelId: z.string().min(1) })
