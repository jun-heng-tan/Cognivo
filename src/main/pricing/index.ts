/**
 * Main/worker-side pricing: loads and validates the bundled price list and fingerprints the
 * effective prices. No electron imports, so workers can use it.
 */
import { createHash } from 'node:crypto'
import bundled from '../../../resources/pricing.json'
import { canonicalPricingJson, validatePriceList, type PriceList } from '../../shared/pricing'

type LoadResult = { ok: true; list: PriceList } | { ok: false; error: string }
let cached: LoadResult | null = null

/** The validated bundled price list (validated once, then cached). */
export function loadBundledPriceList(): LoadResult {
  cached ??= validatePriceList(bundled)
  return cached
}

/** `sha256:` plus the hex digest of the canonical JSON of the given prices. */
export function pricingHash(pricing: PriceList): string {
  return 'sha256:' + createHash('sha256').update(canonicalPricingJson(pricing)).digest('hex')
}
