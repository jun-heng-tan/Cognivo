import type {
  ProjectChangeReason,
  ProjectCost,
  ProjectKind,
  ProjectRating
} from '@shared/ipc-contract'
import { Money } from '../../components/domain/Money'
import { Tooltip } from '../../components/ui/Tooltip'
import { formatCount, formatRating, reasonText } from '../../lib/format'
import { isPartial } from './rows'

// Cells shared by the Projects list and the project detail tables.

export const NO_USAGE = 'No usage in this period'

export const CHANGE_REASON: Record<ProjectChangeReason, string> = {
  all_time: 'No earlier period to compare with All history.',
  no_previous: 'The previous period has no cost to compare with.',
  partial:
    'Not compared, because a cost in this period or the previous one is partial or not available.'
}

const KIND_BADGE: Record<Exclude<ProjectKind, 'normal'>, { word: string; title: string }> = {
  unknown: {
    word: 'Unknown folder',
    title: 'Sessions whose working folder was not recorded.'
  },
  unused: { word: 'Unused', title: 'Added in Settings → Labels. No session uses it yet.' }
}

const responses = (n: number): string => `${formatCount(n)} ${n === 1 ? 'response' : 'responses'}`

/** Why a cost with a value is partial: the messages left out of it. */
export function partialText(cost: ProjectCost): string {
  const parts: string[] = []
  if (cost.unpricedCount > 0)
    parts.push(
      `${responses(cost.unpricedCount)} ${cost.unpricedCount === 1 ? 'uses' : 'use'} a model with no price and ${cost.unpricedCount === 1 ? 'is' : 'are'} left out.`
    )
  if (cost.incompleteCount > 0)
    parts.push(
      `${responses(cost.incompleteCount)} ${cost.incompleteCount === 1 ? 'is' : 'are'} missing token counts and ${cost.incompleteCount === 1 ? 'is' : 'are'} left out.`
    )
  if (parts.length === 0) parts.push(`${reasonText(cost.reason) ?? 'Some responses'} left out.`)
  return `Partial cost: ${parts.join(' ')} The real cost is higher.`
}

/** A dash for a value the project does not have in this period; the reason is read out. */
export function Dash({ why = NO_USAGE }: { why?: string }): React.JSX.Element {
  return (
    <span className="text-ink-muted">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{why}</span>
    </span>
  )
}

export function KindBadge({ kind }: { kind: ProjectKind }): React.JSX.Element | null {
  if (kind === 'normal') return null
  const b = KIND_BADGE[kind]
  return (
    <span
      title={b.title}
      className="ml-1.5 shrink-0 rounded-small border border-dashed border-ink-muted px-1.5 text-2xs font-semibold whitespace-nowrap text-ink-muted"
    >
      {b.word}
    </span>
  )
}

export function CostCell({ cost }: { cost: ProjectCost }): React.JSX.Element {
  return (
    <span className="inline-flex flex-wrap items-baseline justify-end gap-1.5">
      <Money microUsd={cost.microUsd} label={cost.label} reason={cost.reason} />
      {isPartial(cost) ? (
        <Tooltip
          tip={partialText(cost)}
          className="cursor-help rounded-small bg-warn-soft px-1.5 text-2xs font-semibold text-on-warn-soft"
        >
          partial
        </Tooltip>
      ) : null}
    </span>
  )
}

export function RatingCell({ rating: r }: { rating: ProjectRating | null }): React.JSX.Element {
  if (!r) return <Dash />
  if (r.avg === null)
    return (
      <Tooltip
        tip={
          r.of === 1
            ? 'The 1 session is not rated'
            : `None of the ${formatCount(r.of)} sessions is rated`
        }
      >
        <Dash why="Not rated" />
      </Tooltip>
    )
  return (
    <Tooltip tip={`${formatCount(r.rated)} of ${formatCount(r.of)} sessions rated`}>
      <span className="whitespace-nowrap">{formatRating(r.avg)} / 5</span>
    </Tooltip>
  )
}
