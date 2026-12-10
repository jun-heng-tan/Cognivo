import type { TranscriptEntry } from '../../../../../../shared/ipc-contract'
import { CodeBlock } from '../../../../components/ui/CodeBlock'
import { Highlight } from '../../../../components/ui/Highlight'
import { NOT_AVAILABLE, formatUsd } from '../../../../lib/format'
import { OUTCOME, toolLabel } from './CallRow'
import { useTurnUi } from './turn-ui'

type Tool = Extract<TranscriptEntry, { kind: 'tool' }>

const RESPONSE_COST_TIP =
  'Cost of the response that made this call. It includes the response’s text and thinking, so it is not the cost of running the tool.'

const MAX_LINES = 6
const OUTPUT_LABEL = {
  succeeded: 'Result',
  unknown: 'Result',
  errored: 'Result (error)',
  rejected: 'Result (rejected)'
} as const

const BORDER = {
  succeeded: 'border-rule bg-page',
  unknown: 'border-rule bg-page',
  errored: 'border-bad bg-bad-soft',
  rejected: 'border-warn bg-warn-soft'
} as const

export const HIT =
  'outline-3 outline-offset-2 outline-accent motion-safe:transition-[outline-color]'

/** The cost of the response that made a call, and how many calls share it. */
function ResponseCost({ call }: { call: Tool }): React.JSX.Element {
  const f = call.responseCost
  const shared = call.sharedBy > 1 ? ` · shared by ${call.sharedBy} calls` : ''
  return (
    <span
      title={RESPONSE_COST_TIP}
      className="ml-auto flex-none rounded-pill border border-rule bg-panel px-2 py-px text-2xs whitespace-nowrap text-ink-muted tabular-nums"
    >
      {f.value !== null
        ? `response cost ≈ ${formatUsd(f.value)}`
        : `response cost ${NOT_AVAILABLE.toLowerCase()}`}
      {shared}
    </span>
  )
}

/** One tool call inside a turn: name, input, outcome and what it changed or returned (spec §7.2). */
export function ToolRow({ call, scope }: { call: Tool; scope: string }): React.JSX.Element {
  const ui = useTurnUi()
  const moreKey = `${scope}:${call.callKey}:more`
  const o = OUTCOME[call.outcome]
  const edits = call.input.edit ?? []
  return (
    <div
      data-call={call.callKey}
      className={`overflow-hidden rounded-control border ${BORDER[call.outcome]} ${ui.hit === call.callKey ? HIT : ''}`}
    >
      <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
        <span className="flex-none rounded-small bg-accent-soft px-1.5 font-bold text-accent-strong">
          {toolLabel(call.tool, call.mcpServer)}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono">
          <Highlight text={call.input.summary} query={ui.query} />
        </span>
        <ResponseCost call={call} />
        <span className={`flex-none font-semibold whitespace-nowrap ${o.tone}`}>
          {o.icon ? `${o.icon} ` : null}
          {o.word}
        </span>
      </div>
      {edits.map((e, i) => (
        <div key={i}>
          <CodeBlock label="old_string" tone="old" text={e.old} query={ui.query} />
          <CodeBlock label="new_string" tone="new" text={e.new} query={ui.query} />
        </div>
      ))}
      {call.input.write !== undefined ? (
        <CodeBlock label="Content" text={call.input.write} query={ui.query} />
      ) : null}
      {call.output !== null ? (
        <CodeBlock
          label={OUTPUT_LABEL[call.outcome]}
          tone={call.outcome === 'errored' ? 'error' : 'plain'}
          text={call.output}
          query={ui.query}
          maxLines={MAX_LINES}
          expanded={ui.open.has(moreKey)}
          onExpand={() => ui.toggle(moreKey)}
        />
      ) : (
        <p className="m-0 border-t border-rule px-2.5 py-1.5 text-xs text-ink-muted">
          No result was recorded.
        </p>
      )}
      {call.outputTruncated ? (
        <p className="m-0 px-2.5 pb-1.5 text-xs text-ink-muted">
          Output cut at 200,000 characters.
        </p>
      ) : null}
    </div>
  )
}
