import type { PricingRow, PricingRules as Rules } from '../../../../../shared/ipc-contract'
import { formatCount } from '../../../lib/format'
import { formatRate } from './rates'

export function PricingRules({
  rules,
  models
}: {
  rules: Rules
  models: readonly PricingRow[]
}): React.JSX.Element {
  const name = (id: string): string => models.find((m) => m.modelId === id)?.label ?? id
  const items: string[] = []
  for (const [id, r] of Object.entries(rules.models)) {
    if (r.longContext)
      items.push(
        `${name(id)}: above ${formatCount(r.longContext.thresholdInputTokens)} input tokens, input is ×${r.longContext.inputMultiplier} and output is ×${r.longContext.outputMultiplier}.`
      )
    if (r.fastMultiplier !== undefined)
      items.push(`${name(id)}: fast mode costs ×${r.fastMultiplier}.`)
  }
  items.push(`Web search: ${formatRate(rules.webSearchPerRequest)} per request.`)
  for (const [geo, m] of Object.entries(rules.inferenceGeoMultiplier))
    items.push(`Data residency (${geo}): ×${m}.`)
  return (
    <div className="mt-4 flex flex-col gap-2">
      <h3 className="m-0 text-md font-bold">Pricing rules</h3>
      <p className="m-0 text-sm text-ink-muted">These come with the app and cannot be edited.</p>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  )
}
