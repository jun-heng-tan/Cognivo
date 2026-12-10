import { useId, useState } from 'react'
import type { SessionDetail } from '../../../../../shared/ipc-contract'
import { Button } from '../../../components/ui/Button'
import { CertaintyMark } from '../../../components/ui/CertaintyMark'
import { Panel } from '../../../components/ui/Panel'
import { NOT_AVAILABLE, formatCount, formatTokens, formatUsd } from '../../../lib/format'
import { useSubagentDescriptions, type SubagentDescriptions } from './useSubagentDescriptions'
import { COST_RULE, Empty, Value, plural } from './values'

const FIRST = 5

function Description({
  all,
  agentId
}: {
  all: SubagentDescriptions
  agentId: string
}): React.JSX.Element {
  if (all === 'loading') return <span className="text-ink-muted">Loading</span>
  const text = all === 'failed' ? null : (all[agentId] ?? null)
  if (text !== null) return <>{text}</>
  return (
    <span className="text-ink-muted">
      {NOT_AVAILABLE} ({all === 'failed' ? 'could not be read' : 'no description in Claude’s files'}
      )
    </span>
  )
}

/** One row per subagent run (plan D20). */
export function SubagentsPanel({ detail }: { detail: SessionDetail }): React.JSX.Element {
  const runs = detail.summary.subagents
  const descriptions = useSubagentDescriptions(detail.sessionId, runs.length)
  const [all, setAll] = useState(false)
  const tableId = useId()
  const head = 'py-1.5 pr-3 font-semibold'
  const num = 'py-2 pr-3 text-right whitespace-nowrap tabular-nums'

  return (
    <Panel title="Subagents" aside={<CertaintyMark label="estimated" rule={COST_RULE} />}>
      {runs.length === 0 ? (
        <Empty>No subagents in this session.</Empty>
      ) : (
        <>
          <p className="mt-0 mb-2 text-sm text-ink-muted">
            {plural(runs.length, 'run', 'runs')} ·{' '}
            <Value f={detail.summary.cost.subagent} show={(n) => `≈ ${formatUsd(n)}`} />. Counts and
            tokens are measured; cost is an estimate. Descriptions are read from Claude’s files and
            never stored.
          </p>
          <div className="max-w-full overflow-x-auto">
            <table id={tableId} className="w-full border-collapse text-sm">
              <caption className="sr-only">Subagent runs</caption>
              <thead>
                <tr className="border-b border-rule text-left text-xs text-ink-muted">
                  <th scope="col" className={head}>
                    Type
                  </th>
                  <th scope="col" className={head}>
                    Description
                  </th>
                  <th scope="col" className={head}>
                    Skill
                  </th>
                  <th scope="col" className={head}>
                    Model
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    Tokens
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    Cost
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    Tools
                  </th>
                  <th scope="col" className={`${head} text-right`}>
                    Errors
                  </th>
                </tr>
              </thead>
              <tbody>
                {(all ? runs : runs.slice(0, FIRST)).map((r) => (
                  <tr key={r.agentId} className="border-b border-rule align-top last:border-b-0">
                    <th scope="row" className="py-2 pr-3 text-left font-semibold">
                      {r.type ?? (
                        <span className="font-normal text-ink-muted">{NOT_AVAILABLE}</span>
                      )}
                    </th>
                    <td className="min-w-40 py-2 pr-3">
                      <Description all={descriptions} agentId={r.agentId} />
                    </td>
                    <td className="py-2 pr-3">
                      {r.skills.length > 0 ? (
                        r.skills.join(', ')
                      ) : (
                        <span className="text-ink-muted">No skill</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {r.models.length > 0 ? (
                        r.models.join(', ')
                      ) : (
                        <span className="text-ink-muted">{NOT_AVAILABLE}</span>
                      )}
                    </td>
                    <td className={num}>
                      <Value f={r.tokens} show={(n) => formatTokens(n, true)} />
                    </td>
                    <td className={num}>
                      <Value f={r.cost} show={(n) => `≈ ${formatUsd(n)}`} />
                    </td>
                    <td className={num}>{formatCount(r.toolCalls)}</td>
                    <td className={num}>
                      <Value f={r.errored} show={formatCount} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {runs.length > FIRST ? (
            <div className="mt-3">
              <Button aria-expanded={all} aria-controls={tableId} onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show all ${formatCount(runs.length)}`}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Panel>
  )
}
