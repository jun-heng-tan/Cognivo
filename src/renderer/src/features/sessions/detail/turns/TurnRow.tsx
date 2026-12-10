import { useId, type ReactNode } from 'react'
import type { TranscriptMissingReason, TurnFigureRow } from '../../../../../../shared/ipc-contract'
import { CertaintyMark } from '../../../../components/ui/CertaintyMark'
import { Highlight } from '../../../../components/ui/Highlight'
import {
  NOT_AVAILABLE,
  formatClock,
  formatCount,
  formatDuration,
  formatTokens,
  formatUsd
} from '../../../../lib/format'
import { COST_RULE, Value, plural } from '../values'

/** Why the file could not be read, as the end of "Message text is unavailable for this turn: …". */
export const MISSING_WHY: Record<TranscriptMissingReason, string> = {
  file_missing: 'Claude’s file for this session was not found.',
  outside_sources: 'Claude’s file is outside the folders Cognivo reads.',
  unreadable: 'Claude’s file could not be read.'
}

/** The tools that errored: the first 3, then "+n". */
export const erroredList = (names: string[]): string =>
  names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ')

/** "n errored · tools · ≈ $x": the errored calls, the tools that made them, and the cost of their responses. */
const errored = (f: TurnFigureRow, tools: string): string =>
  `${formatCount(f.erroredCalls)} errored · ${tools}${
    f.erroredCost.value !== null ? ` · ≈ ${formatUsd(f.erroredCost.value)}` : ''
  }`

const AFTER_SYNC = 'Figures arrive after the next sync.'
/** Session start has no figures when no response or call lands in it; that is not a missing sync. */
const START_EMPTY = 'No responses or tool calls before your first prompt.'

function Meta({
  f,
  start,
  entries
}: {
  f: TurnFigureRow | null
  start: boolean
  entries: number | null
}): React.JSX.Element {
  const before =
    start && entries !== null ? (
      <span>{plural(entries, 'entry', 'entries')} before your first prompt</span>
    ) : null
  if (!f) return before ?? <span>{start ? START_EMPTY : AFTER_SYNC}</span>
  return (
    <>
      {start ? (
        before
      ) : (
        <span>
          {f.promptedAt ? formatClock(f.promptedAt) : NOT_AVAILABLE}
          {' · '}
          <Value f={f.durationMs} show={formatDuration} />
        </span>
      )}
      <span>
        <Value f={f.tokens} show={(n) => `${formatTokens(n, true)} tokens`} />
      </span>
      <span>
        <Value f={f.cost} show={(n) => `≈ ${formatUsd(n)}`} />
        {f.cost.value !== null ? (
          <>
            {' '}
            <CertaintyMark label="estimated" rule={COST_RULE} />
          </>
        ) : null}
      </span>
      <span>{plural(f.toolCalls, 'tool call', 'tool calls')}</span>
      {f.erroredCalls > 0 ? (
        <span
          className="font-semibold text-bad"
          title="Cost of the responses that made the errored calls"
        >
          ✕ {errored(f, erroredList(f.erroredTools))}
        </span>
      ) : null}
      {f.skills.map((s) => (
        <span
          key={s}
          className="rounded-pill border border-rule bg-page px-2 py-px text-2xs font-semibold text-ink"
        >
          {s}
        </span>
      ))}
      {f.hasCompaction ? <span className="font-semibold">⟲ Compaction</span> : null}
      {f.subagentRuns.length > 0 ? <span className="font-semibold">⑂ Subagent</span> : null}
    </>
  )
}

/** The stored figures of a turn (and, without the file, why its text is missing). */
function TurnFacts({
  f,
  start,
  missing
}: {
  f: TurnFigureRow | null
  start: boolean
  missing: TranscriptMissingReason | null
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2.5 text-sm">
      {missing ? (
        <p className="m-0 rounded-small border-l-3 border-l-warn bg-warn-soft p-2.5 text-on-warn-soft">
          Message text is unavailable for this turn: {MISSING_WHY[missing]}
        </p>
      ) : null}
      {f ? (
        <>
          <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
            <b>Stored figures</b>
            <span>
              <Value f={f.tokens} show={(n) => `${formatTokens(n)} tokens`} />
            </span>
            <span>
              <Value f={f.cost} show={(n) => `≈ ${formatUsd(n)}`} />
            </span>
            <span>{plural(f.toolCalls, 'tool call', 'tool calls')}</span>
            <span>
              {f.erroredCalls > 0 ? `✕ ${errored(f, f.erroredTools.join(', '))}` : '0 errored'}
            </span>
            {f.subagentRuns.length > 0 ? (
              <span>{plural(f.subagentRuns.length, 'subagent run', 'subagent runs')}</span>
            ) : null}
            {f.hasCompaction ? <span>Compaction</span> : null}
          </p>
          {f.tools.length > 0 ? (
            <p className="m-0 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
              <b>Tools</b>
              {f.tools.map((t) => (
                <span key={t.name}>
                  <b>{t.calls}</b> {t.name}
                </span>
              ))}
            </p>
          ) : null}
        </>
      ) : (
        <p className="m-0 text-ink-muted">{start ? START_EMPTY : AFTER_SYNC}</p>
      )}
    </div>
  )
}

export interface TurnRowProps {
  /** 1-based; null for "Session start". */
  number: number | null
  /** The text preview; null when the file is missing. */
  preview: string | null
  /** Entries in the turn from the file; null when the file is missing. */
  entries: number | null
  figures: TurnFigureRow | null
  /** Set when the file is missing; the row then shows the reason when open. */
  missing: TranscriptMissingReason | null
  expanded: boolean
  onToggle: () => void
  /** Find text, highlighted in the preview. */
  query?: string
  /** This row holds the current Find match. */
  current?: boolean
  /** The open body when the file is read (the expanded turn); without it the stored figures show. */
  children?: ReactNode
}

/** One turn: number, preview, a meta line of stored figures, and an expandable body. */
export function TurnRow({
  number,
  preview,
  entries,
  figures,
  missing,
  expanded,
  onToggle,
  query,
  current = false,
  children
}: TurnRowProps): React.JSX.Element {
  const bodyId = useId()
  const start = number === null
  const hasErrors = (figures?.erroredCalls ?? 0) > 0
  return (
    <article
      className={`overflow-hidden rounded-panel border ${
        start ? 'border-dashed bg-transparent' : 'bg-panel'
      } ${expanded ? 'border-accent' : 'border-rule'} ${current ? 'outline-2 outline-offset-1 outline-accent' : ''} ${hasErrors ? 'border-l-[3px] border-l-bad' : ''}`}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? bodyId : undefined}
        onClick={onToggle}
        className="grid w-full cursor-pointer grid-cols-[34px_minmax(0,1fr)_18px] items-start gap-2.5 border-0 bg-transparent px-3 py-2.5 text-left hover:bg-accent-soft"
      >
        <span className="pt-0.5 text-xs font-bold text-ink-muted tabular-nums">
          {start ? '•' : `#${number}`}
        </span>
        <span className="min-w-0">
          <span
            className={`block truncate ${
              !start && preview === null ? 'text-ink-muted italic' : 'font-semibold'
            }`}
          >
            {start ? (
              'Session start'
            ) : preview === null ? (
              'Prompt text unavailable'
            ) : (
              <Highlight text={preview} query={query} />
            )}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted tabular-nums">
            <Meta f={figures} start={start} entries={entries} />
          </span>
        </span>
        <span aria-hidden="true" className={`pt-0.5 text-ink-muted ${expanded ? 'rotate-90' : ''}`}>
          ▸
        </span>
      </button>
      {expanded ? (
        <div id={bodyId} className="border-t border-rule pt-3 pr-3.5 pb-3.5 pl-14">
          {children ?? <TurnFacts f={figures} start={start} missing={missing} />}
        </div>
      ) : null}
    </article>
  )
}
