import type { Figure as Fig, SessionDetail } from '../../../../../shared/ipc-contract'
import {
  NOT_AVAILABLE,
  formatCount,
  formatPercent,
  formatTokens,
  formatUsd
} from '../../../lib/format'
import { Value } from './values'

export interface CostRow {
  id: string
  name: string
  /** Shown in a Calls column when any row has it; null leaves the cell empty. */
  calls?: number | null
  /** Shown in an Errors column when any row has it; null leaves the cell empty. */
  errors?: Fig<number> | null
  tokens: Fig<number>
  cost: Fig<number>
  /** The part of cost from subagents. */
  subagentCost?: number | null
  costShare: number | null
  /** A catch-all row such as "No skill". */
  rest?: boolean
}

/** Tokens, cost and share of cost per row, with a total row that matches the session. */
export function CostTable({
  caption,
  header,
  rows,
  s,
  noResponsesText = 'No responses attributed',
  totals
}: {
  caption: string
  header: string
  rows: readonly CostRow[]
  s: SessionDetail['summary']
  /** Shown for a row with no responses, in place of its figures. */
  noResponsesText?: string
  /** Calls and errors in the total row, when the table has those columns. */
  totals?: { calls: Fig<number>; errors: Fig<number> }
}): React.JSX.Element {
  const withCalls = rows.some((r) => r.calls !== undefined)
  const withErrors = rows.some((r) => r.errors !== undefined)
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-rule text-xs text-ink-muted">
            <th scope="col" className="py-1.5 text-left font-semibold">
              {header}
            </th>
            {withCalls ? (
              <th scope="col" className="py-1.5 pl-3 text-right font-semibold">
                Calls
              </th>
            ) : null}
            {withErrors ? (
              <th scope="col" className="py-1.5 pl-3 text-right font-semibold">
                Errors
              </th>
            ) : null}
            <th scope="col" className="py-1.5 pl-3 text-right font-semibold">
              Tokens
            </th>
            <th scope="col" className="py-1.5 pl-3 text-right font-semibold">
              Cost
            </th>
            <th scope="col" className="w-[36%] py-1.5 pl-4 text-left font-semibold">
              Share of cost
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-rule">
              <th
                scope="row"
                className={`py-2 text-left ${r.rest ? 'font-normal text-ink-muted' : 'font-semibold'}`}
              >
                {r.name}
              </th>
              {withCalls ? (
                <td className="py-2 pl-3 text-right tabular-nums">
                  {r.calls !== undefined && r.calls !== null ? formatCount(r.calls) : null}
                </td>
              ) : null}
              {withErrors ? (
                <td className="py-2 pl-3 text-right tabular-nums">
                  {r.errors ? <Value f={r.errors} show={formatCount} /> : null}
                </td>
              ) : null}
              {r.tokens.reason === 'no_responses' ? (
                <td colSpan={3} className="py-2 pl-3 text-right text-xs text-ink-muted">
                  {noResponsesText}
                </td>
              ) : (
                <>
                  <td className="py-2 pl-3 text-right tabular-nums">
                    <Value f={r.tokens} show={(n) => formatTokens(n, true)} />
                  </td>
                  <td className="py-2 pl-3 text-right tabular-nums">
                    <Value f={r.cost} show={(n) => `≈ ${formatUsd(n)}`} />
                    {r.subagentCost ? (
                      <span className="block text-xs text-ink-muted">
                        incl. ≈ {formatUsd(r.subagentCost)} subagents
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pl-4">
                    {r.costShare === null ? (
                      <span className="text-xs text-ink-muted">{NOT_AVAILABLE}</span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <span
                          className="block h-2 flex-1 overflow-hidden rounded-small bg-rule"
                          aria-hidden="true"
                        >
                          <span
                            className="block h-full bg-accent"
                            style={{ width: `${Math.round(r.costShare * 100)}%` }}
                          />
                        </span>
                        <span className="w-12 text-right text-xs text-ink-muted tabular-nums">
                          {formatPercent(r.costShare)}
                        </span>
                      </span>
                    )}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-bold">
            <th scope="row" className="py-2 text-left">
              Total
            </th>
            {withCalls ? (
              <td className="py-2 pl-3 text-right tabular-nums">
                {totals ? <Value f={totals.calls} show={formatCount} /> : null}
              </td>
            ) : null}
            {withErrors ? (
              <td className="py-2 pl-3 text-right tabular-nums">
                {totals ? <Value f={totals.errors} show={formatCount} /> : null}
              </td>
            ) : null}
            <td className="py-2 pl-3 text-right tabular-nums">
              <Value f={s.tokens.total} show={(n) => formatTokens(n, true)} />
            </td>
            <td className="py-2 pl-3 text-right tabular-nums">
              <Value f={s.cost} show={(n) => `≈ ${formatUsd(n)}`} />
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
