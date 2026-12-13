import type { ProjectHeadline, ProjectTokens } from '@shared/ipc-contract'
import { KpiCard, KpiGrid } from '@renderer/components/domain/KpiCard'
import { ESTIMATED_RULE } from '@renderer/components/domain/Money'
import {
  formatChange,
  formatCount,
  formatTokens,
  formatUsd,
  reasonText
} from '@renderer/lib/format'
import { CHANGE_REASON } from '../cells'

const MISSING_TOKENS = reasonText('incomplete')

const tok = (n: number | null): string => (n === null ? 'not available' : formatTokens(n, true))

function tokenSplit(t: ProjectTokens): string {
  return `Input ${tok(t.input)} · output ${tok(t.output)} · cache read ${tok(t.cacheRead)} · cache write ${tok(t.cacheWrite)}`
}

function changeText(h: ProjectHeadline): string {
  const c = h.change
  if (c.value === null) return `Not compared. ${CHANGE_REASON[c.reason ?? 'no_previous']}`
  const was = c.previousMicroUsd === null ? '' : ` · was ${formatUsd(c.previousMicroUsd)}`
  return `${formatChange(c.value)} vs previous period${was}`
}

/** The detail's headline: cost, tokens, sessions, rating and cache hit rate (OD36). */
export function KpiStrip({ headline: h }: { headline: ProjectHeadline }): React.JSX.Element {
  const rated = h.rating
  return (
    <KpiGrid columns={5}>
      <KpiCard
        label="Cost"
        value={h.cost.microUsd}
        format="usd"
        certainty={h.cost.label}
        rule={ESTIMATED_RULE}
        unavailableReason={reasonText(h.cost.reason)}
        footnote={changeText(h)}
      />
      <KpiCard
        label="Tokens"
        value={h.tokens.total}
        format="tokens"
        certainty="measured"
        rule="Input, output, cache read and cache write tokens in this period."
        unavailableReason={MISSING_TOKENS}
        footnote={tokenSplit(h.tokens)}
      />
      <KpiCard
        label="Sessions"
        value={h.sessions}
        certainty="measured"
        rule="Sessions with usage in this period."
        footnote={`${formatCount(h.activeDays)} active ${h.activeDays === 1 ? 'day' : 'days'}`}
      />
      <KpiCard
        label="Avg rating"
        value={rated.avg}
        format="rating"
        unit="/ 5"
        certainty="measured"
        rule="The mean of rated sessions only. Unrated sessions are not counted as 0."
        unavailableReason={
          rated.of === 1
            ? 'The 1 session is not rated'
            : `None of the ${formatCount(rated.of)} sessions is rated`
        }
        footnote={
          rated.avg === null
            ? undefined
            : `${formatCount(rated.rated)} of ${formatCount(rated.of)} sessions rated`
        }
      />
      <KpiCard
        label="Cache hit rate"
        value={h.cacheHitRate}
        format="percent"
        certainty="measured"
        rule="Cache read ÷ (input + cache read + cache write) tokens. Cached tokens cost far less than uncached ones."
        unavailableReason={MISSING_TOKENS}
        footnote="Cache read ÷ all input tokens"
      />
    </KpiGrid>
  )
}
