import type { CallOutcome, CallRow as Call } from '../../../../../../shared/ipc-contract'
import {
  NOT_AVAILABLE,
  formatClock,
  formatTokens,
  formatUsd,
  reasonText
} from '../../../../lib/format'
import { plural } from '../values'

/** Height of one row; the list is virtualised with it. */
export const CALL_ROW_HEIGHT = 46

/** Column widths shared by the header and the rows. Below 1000 px only tool, outcome and cost stay. */
export const CALL_COLUMNS =
  'grid grid-cols-[minmax(0,1fr)_96px_72px_56px_128px_168px] items-center gap-2.5 px-3 max-narrow:grid-cols-[minmax(0,1fr)_96px_132px]'
export const CALL_HIDDEN_NARROW = 'max-narrow:hidden'

export const OUTCOME: Record<CallOutcome, { icon: string; word: string; tone: string }> = {
  succeeded: { icon: '✓', word: 'Succeeded', tone: 'text-ok' },
  errored: { icon: '✕', word: 'Errored', tone: 'text-bad' },
  rejected: { icon: '⊘', word: 'Rejected', tone: 'text-warn' },
  unknown: { icon: '', word: 'Unknown', tone: 'text-ink-muted' }
}

const RULE: Record<CallOutcome, string> = {
  succeeded: 'border-l-transparent',
  errored: 'border-l-bad',
  rejected: 'border-l-warn',
  unknown: 'border-l-transparent'
}

/** The note under the cost: why it is missing, who shares it, and the run an Agent call started. */
export function costNote(r: Call): string {
  const run = r.run
  return [
    r.responseCost.value === null
      ? `${NOT_AVAILABLE.toLowerCase()} · ${(reasonText(r.responseCost.reason) ?? 'no price').toLowerCase()}`
      : null,
    r.sharedBy > 1 ? `shared by ${r.sharedBy} calls` : null,
    run
      ? [
          run.cost.value !== null ? `run ≈ ${formatUsd(run.cost.value)}` : 'run cost not available',
          run.tokens.value !== null ? `${formatTokens(run.tokens.value, true)} tokens` : null,
          plural(run.toolCalls, 'call', 'calls'),
          run.errored.value !== null ? plural(run.errored.value, 'error', 'errors') : null
        ]
          .filter((p): p is string => p !== null)
          .join(' · ')
      : null
  ]
    .filter((p): p is string => p !== null)
    .join(' · ')
}

/** A tool's name; an MCP tool reads "server · tool". */
export function toolLabel(tool: string, mcpServer: string | null): string {
  return mcpServer !== null ? `${mcpServer} · ${tool.slice(`mcp__${mcpServer}__`.length)}` : tool
}

/** One tool call. Stored figures only; a click opens the call inside its turn. */
export function CallRow({
  call: r,
  onOpen
}: {
  call: Call
  onOpen?: (call: Call) => void
}): React.JSX.Element {
  const o = OUTCOME[r.outcome]
  const note = costNote(r)
  const label = toolLabel(r.tool, r.mcpServer)
  return (
    <div
      role="row"
      tabIndex={onOpen ? 0 : undefined}
      aria-label={
        onOpen
          ? `Open ${label} call in ${r.turnNumber !== null ? `turn #${r.turnNumber}` : 'Session start'}`
          : undefined
      }
      onClick={onOpen ? () => onOpen(r) : undefined}
      onKeyDown={
        onOpen
          ? (e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return
              e.preventDefault()
              onOpen(r)
            }
          : undefined
      }
      style={{ height: CALL_ROW_HEIGHT }}
      className={`${CALL_COLUMNS} border-b border-l-[3px] border-b-rule bg-panel text-sm ${RULE[r.outcome]} ${onOpen ? 'cursor-pointer hover:bg-accent-soft' : ''}`}
    >
      <span role="cell" className="flex min-w-0 items-center gap-2">
        <span className="truncate rounded-small bg-accent-soft px-1.5 text-xs font-bold text-accent-strong">
          {label}
        </span>
      </span>
      <span role="cell" className={`text-xs font-semibold whitespace-nowrap ${o.tone}`}>
        {o.icon ? `${o.icon} ` : null}
        {o.word}
      </span>
      <span role="cell" className={`${CALL_HIDDEN_NARROW} text-xs text-ink-muted tabular-nums`}>
        {r.occurredAt ? formatClock(r.occurredAt) : NOT_AVAILABLE}
      </span>
      <span role="cell" className={`${CALL_HIDDEN_NARROW} text-xs text-ink-muted tabular-nums`}>
        {r.turnNumber !== null ? `#${r.turnNumber}` : 'Start'}
      </span>
      <span
        role="cell"
        className={`${CALL_HIDDEN_NARROW} truncate text-xs ${r.where.kind === 'subagent' ? 'font-semibold text-accent-strong' : 'text-ink-muted'}`}
      >
        {r.where.kind === 'subagent'
          ? `Subagent${r.where.agentType ? ` · ${r.where.agentType}` : ''}`
          : 'Main thread'}
      </span>
      <span role="cell" className="flex min-w-0 flex-col items-end tabular-nums">
        <b className="font-semibold">
          {r.responseCost.value !== null ? (
            `≈ ${formatUsd(r.responseCost.value)}`
          ) : (
            <span className="text-ink-muted">{NOT_AVAILABLE}</span>
          )}
        </b>
        {note ? (
          <small
            title={note}
            className={`max-w-full truncate text-2xs ${r.responseCost.value === null ? 'text-warn' : 'text-ink-muted'}`}
          >
            {note}
          </small>
        ) : null}
      </span>
    </div>
  )
}
