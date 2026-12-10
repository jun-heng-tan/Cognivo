import type { PricingFieldError, PricingTokenRates } from '../../../../../shared/ipc-contract'

export type RateKey = keyof PricingTokenRates

export const RATE_FIELDS: readonly { key: RateKey; label: string }[] = [
  { key: 'input', label: 'Input' },
  { key: 'output', label: 'Output' },
  { key: 'cacheWrite5m', label: 'Cache write (5 min)' },
  { key: 'cacheWrite1h', label: 'Cache write (1 hour)' },
  { key: 'cacheRead', label: 'Cache read' }
]

const LABEL = new Map(RATE_FIELDS.map((f) => [f.key as string, f.label]))

/** "$5.00", "$0.0375": at least two decimals, at most four. */
export function formatRate(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
}

const NUMBER = /^-?(\d+\.?\d*|\.\d+)$/

/** Mirrors the main process: required, a number, at least 0, at most 4 decimal places. */
export function validateRate(label: string, text: string): string | null {
  const t = text.trim()
  if (t === '') return `${label} is required.`
  if (!NUMBER.test(t)) return `${label} must be a number.`
  if (Number(t) < 0) return `${label} must be 0 or more.`
  const decimals = t.split('.')[1] ?? ''
  if (decimals.length > 4) return `${label} can have at most 4 decimal places.`
  return null
}

export function serverMessage(e: PricingFieldError): string {
  const label = LABEL.get(e.field) ?? e.field
  switch (e.code) {
    case 'required':
      return `${label} is required.`
    case 'negative':
      return `${label} must be 0 or more.`
    case 'too_many_decimals':
      return `${label} can have at most 4 decimal places.`
    case 'invalid_number':
      return `${label} must be a number.`
    default:
      return `${label} could not be saved.`
  }
}
