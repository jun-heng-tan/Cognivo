import type { CertaintyLabel } from '../../../../../shared/ipc-contract'
import { CertaintyMark } from '../../../components/ui/CertaintyMark'
import { NOT_AVAILABLE, formatUsd, reasonText } from '../../../lib/format'

export const ESTIMATED_RULE ='Estimated from token usage at API list prices.'

/** A dollar figure with its certainty tag; null shows "Not available" and the reason, never $0. */
export function Money({
  microUsd,
  label,
  reason
}: {
  microUsd: number | null
  label: CertaintyLabel
  reason?: string
}): React.JSX.Element {
  return (
    <span className="inline-flex flex-wrap items-baseline justify-end gap-2">
      {microUsd === null ? (
        <>
          <span>{NOT_AVAILABLE}</span>
          {reasonText(reason) ? (
            <span className="text-xs text-ink-muted">{reasonText(reason)}</span>
          ) : null}
        </>
      ) : (
        <span>{formatUsd(microUsd)}</span>
      )}
      <CertaintyMark
        label={label}
        rule={label === 'estimated' ? ESTIMATED_RULE : undefined}
      />
    </span>
  )
}

export function plural(n: number, noun: string): string {
  return `${new Intl.NumberFormat('en-US').format(n)} ${noun}${n === 1 ? '' : 's'}`
}
