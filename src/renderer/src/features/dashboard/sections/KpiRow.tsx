import type { DashboardData } from '../../../../../shared/ipc-contract'
import { KpiCard, KpiGrid } from '../../../components/ui/KpiCard'
import { reasonText } from '../../../lib/format'
import { plural } from './Money'

export function KpiRow({ data }: { data: DashboardData }): React.JSX.Element {
  const { spend, sessions, projects, toolErrorRate } = data.headline
  return (
    <KpiGrid>
      <KpiCard
        label="Spend"
        value={spend.microUsd}
        format="usd"
        certainty={spend.label}
        rule="The cost Claude Code recorded for sessions that have ended (USD). Running sessions are not included. For a subscription this is a comparison, not a bill."
        unavailableReason={reasonText(spend.reason)}
        footnote="Not a bill, for subscribers"
      />
      <KpiCard
        label="Sessions"
        value={sessions.value}
        certainty={sessions.label}
        rule="Sessions with activity in this range."
        footnote={`Across ${plural(projects.value, 'project')}`}
      />
      <KpiCard
        label="Tool error rate"
        value={toolErrorRate.value}
        format="percent"
        certainty={toolErrorRate.label}
        rule={`Failed tool calls divided by all ${new Intl.NumberFormat('en-US').format(toolErrorRate.toolCalls)} tool calls in this range.`}
        unavailableReason={reasonText(toolErrorRate.reason)}
        footnote="Failed actions ÷ all actions"
      />
      <KpiCard
        label="Rated sessions"
        value={null}
        certainty="measured"
        unavailableReason="Not available yet. You cannot rate sessions in this version."
        footnote="Your own ratings"
      />
    </KpiGrid>
  )
}
