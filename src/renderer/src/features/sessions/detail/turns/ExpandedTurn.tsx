import type { ReactNode } from 'react'
import type { TranscriptEntry } from '../../../../../../shared/ipc-contract'
import { Highlight } from '../../../../components/ui/Highlight'
import { formatTokens } from '../../../../lib/format'
import { SubagentRun } from './SubagentRun'
import { ToolRow } from './ToolRow'
import { useTurnUi } from './turn-ui'
import type { TurnContentState } from './useTurnContent'
import { MISSING_WHY } from './TurnRow'

const NOTE = 'border-l-3 border-l-rule pl-2.5 text-xs text-ink-muted'

/** A `<details>` whose open state lives in the list (keyed by `id`), so it survives a row being virtualised away. */
function Fold({
  id,
  summary,
  className,
  children
}: {
  id: string
  summary: string
  className: string
  children: ReactNode
}): React.JSX.Element {
  const ui = useTurnUi()
  const open = ui.open.has(id)
  return (
    <details
      open={open}
      onToggle={(ev) => {
        if (ev.currentTarget.open !== open) ui.toggle(id)
      }}
      className={className}
    >
      <summary className="cursor-pointer text-xs text-ink-muted">{summary}</summary>
      {children}
    </details>
  )
}

function Entry({
  entry: e,
  scope,
  index
}: {
  entry: TranscriptEntry
  scope: string
  index: number
}): React.JSX.Element | null {
  const ui = useTurnUi()
  const hl = (text: string): React.JSX.Element => <Highlight text={text} query={ui.query} />
  switch (e.kind) {
    case 'prompt':
      return (
        <div className="rounded-control bg-accent-soft px-3 py-2 text-sm whitespace-pre-wrap">
          <div className="mb-0.5 text-2xs font-bold text-accent-strong">You</div>
          {hl(e.text)}
        </div>
      )
    case 'text':
      return (
        <div className="text-sm">
          <div className="mb-0.5 text-2xs font-bold text-ink-muted">Claude</div>
          <p className="m-0 whitespace-pre-wrap">{hl(e.text)}</p>
        </div>
      )
    case 'thinking':
      return (
        <Fold id={`${scope}:think:${index}`} summary="Thinking" className="text-sm">
          <p className="mt-1.5 mb-0 ml-3.5 whitespace-pre-wrap text-ink-muted italic">
            {hl(e.text)}
          </p>
        </Fold>
      )
    case 'slash':
      return (
        <div className="text-sm">
          <span className="rounded-control border border-rule bg-page px-2 py-px font-mono font-semibold">
            {hl(`${e.command}${e.args ? ` ${e.args}` : ''}`)}
          </span>{' '}
          <span className="text-xs text-ink-muted">slash command · not a prompt</span>
          {e.output ? (
            <div className="mt-1 text-xs whitespace-pre-wrap text-ink-muted">{hl(e.output)}</div>
          ) : null}
        </div>
      )
    case 'injected':
      return (
        <div className={`${NOTE} whitespace-pre-wrap`}>
          <div className="font-semibold">{e.label} · not a prompt</div>
          {hl(e.text)}
        </div>
      )
    case 'notification':
      return (
        <div className={`${NOTE} whitespace-pre-wrap`}>
          <div className="font-semibold">Task notification · not a prompt</div>
          {hl(e.text)}
        </div>
      )
    case 'compaction': {
      const tokens =
        e.preTokens !== null && e.postTokens !== null
          ? ` · ${formatTokens(e.preTokens, true)} → ${formatTokens(e.postTokens, true)} tokens`
          : ''
      return (
        <div className="rounded-control border border-dashed border-series-4 px-3 py-2 text-xs">
          <span className="font-semibold text-series-4">⟲ Context compacted</span>
          <span className="text-ink-muted">
            {e.trigger ? ` (${e.trigger})` : ''}
            {tokens}
          </span>
          {e.summary ? (
            <Fold id={`${scope}:summary:${index}`} summary="Summary" className="mt-1">
              <p className="mt-1 mb-0 whitespace-pre-wrap text-ink-muted">{hl(e.summary)}</p>
            </Fold>
          ) : null}
        </div>
      )
    }
    case 'system':
      return e.text ? (
        <div className="text-xs text-ink-muted">
          {e.subtype} · {hl(e.text)}
        </div>
      ) : null
    case 'tool':
      return <ToolRow call={e} scope={scope} />
    case 'subagent':
      return (
        <SubagentRun
          entry={e}
          scope={scope}
          renderEntries={(entries, nested) => <EntryList entries={entries} scope={nested} />}
        />
      )
  }
}

/** Entries in file order. `scope` keeps the keys of what the reader opened apart between turns and subagent runs. */
function EntryList({
  entries,
  scope
}: {
  entries: readonly TranscriptEntry[]
  scope: string
}): React.JSX.Element {
  return (
    <>
      {entries.map((e, i) => (
        <Entry key={i} entry={e} scope={scope} index={i} />
      ))}
    </>
  )
}

/** A turn read from Claude's file (spec §7.2); `scope` is the turn's key. */
export function ExpandedTurn({
  scope,
  content
}: {
  scope: string
  content: TurnContentState
}): React.JSX.Element {
  if (content.status === 'loading')
    return (
      <p className="m-0 text-sm text-ink-muted" aria-busy="true">
        Loading this turn…
      </p>
    )
  if (content.status === 'failed')
    return <p className="m-0 text-sm text-bad">This turn could not be read from Claude’s file.</p>
  if (content.status === 'missing')
    return (
      <p className="m-0 text-sm text-ink-muted">
        Message text is unavailable for this turn: {MISSING_WHY[content.reason]}
      </p>
    )
  return (
    <div className="flex flex-col gap-2.5">
      <EntryList entries={content.content.entries} scope={scope} />
    </div>
  )
}
