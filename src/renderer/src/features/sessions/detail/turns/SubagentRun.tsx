import type { ReactNode } from 'react'
import type { TranscriptEntry } from '../../../../../../shared/ipc-contract'
import { CertaintyMark } from '../../../../components/ui/CertaintyMark'
import { Highlight } from '../../../../components/ui/Highlight'
import { formatTokens, formatUsd } from '../../../../lib/format'
import { COST_RULE, Value, plural } from '../values'
import { MISSING_WHY } from './TurnRow'
import { HIT } from './ToolRow'
import { useTurnUi } from './turn-ui'

type Subagent = Extract<TranscriptEntry, { kind: 'subagent' }>

/** A subagent run inside a turn: its stored figures, and its own entries when the reader opens them. */
export function SubagentRun({
  entry,
  scope,
  renderEntries
}: {
  entry: Subagent
  scope: string
  /** Draws the nested entries; they use the same renderer as the turn. */
  renderEntries: (entries: TranscriptEntry[], scope: string) => ReactNode
}): React.JSX.Element {
  const ui = useTurnUi()
  const key = `${scope}:${entry.callKey}:sub`
  const open = ui.open.has(key)
  const run = entry.run
  return (
    <div
      data-call={entry.callKey}
      className={`rounded-panel border border-series-2 bg-series-2/5 px-3 py-2.5 ${ui.hit === entry.callKey ? HIT : ''}`}
    >
      <div className="flex flex-wrap items-baseline gap-2 text-sm">
        <span className="font-bold text-series-2">
          Subagent{entry.agentType ? ` · ${entry.agentType}` : ''}
        </span>
        {entry.description ? (
          <span>
            <Highlight text={entry.description} query={ui.query} />
          </span>
        ) : null}
      </div>
      <p className="mt-1 mb-1.5 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-ink-muted tabular-nums">
        <span>
          run <Value f={run.cost} show={(n) => `≈ ${formatUsd(n)}`} />
          {run.cost.value !== null ? (
            <>
              {' '}
              <CertaintyMark label="estimated" rule={COST_RULE} />
            </>
          ) : null}
        </span>
        <span>
          <Value f={run.tokens} show={(n) => `${formatTokens(n, true)} tokens`} />
        </span>
        <span>{plural(run.toolCalls, 'tool call', 'tool calls')}</span>
        <span className={run.errored.value ? 'font-semibold text-bad' : undefined}>
          <Value f={run.errored} show={(n) => plural(n, 'error', 'errors')} />
        </span>
      </p>
      {entry.entries !== null ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => ui.toggle(key)}
            className="cursor-pointer border-0 bg-transparent p-0 text-sm font-semibold text-accent-strong hover:underline"
          >
            {open ? 'Hide' : 'View'} entries ({entry.entries.length})
          </button>
          {open ? (
            <div className="mt-2 flex flex-col gap-2 border-l-2 border-series-2 pl-3">
              {renderEntries(entry.entries, `${scope}:${entry.callKey}`)}
            </div>
          ) : null}
        </>
      ) : (
        <p className="m-0 text-xs text-ink-muted">
          The subagent’s entries are unavailable:{' '}
          {entry.missing ? MISSING_WHY[entry.missing] : 'its file could not be read.'}
        </p>
      )}
    </div>
  )
}
