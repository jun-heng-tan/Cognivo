import type { SessionCard as Card } from '../../../../shared/ipc-contract'
import { CertaintyMark } from '../../components/ui/CertaintyMark'
import {
  NOT_AVAILABLE,
  formatCount,
  formatDateTime,
  formatDuration,
  formatTokens,
  formatUsd,
  reasonText
} from '../../lib/format'

const MAX_SKILLS = 3

/** Claude Code's title, or "Untitled session · date, time". Never prompt text. */
export function sessionTitle(card: Pick<Card, 'title' | 'startedAt'>): string {
  if (card.title) return card.title
  return card.startedAt
    ? `Untitled session · ${formatDateTime(card.startedAt)}`
    : 'Untitled session'
}

function Unavailable({ reason }: { reason?: string }): React.JSX.Element {
  const why = reasonText(reason)
  return (
    <span className="text-ink-muted">
      {NOT_AVAILABLE}
      {why ? ` (${why})` : null}
    </span>
  )
}

/**
 * One session in the list: stored figures and the user's labels, never conversation text. A click
 * anywhere on the card opens the detail; the title button is the keyboard and screen-reader control.
 */
export function SessionCard({
  card,
  selected,
  onSelect,
  onOpen
}: {
  card: Card
  selected: boolean
  onSelect: (sessionId: string, selected: boolean) => void
  onOpen: (sessionId: string) => void
}): React.JSX.Element {
  const title = sessionTitle(card)
  const extraSkills = card.skills.length - MAX_SKILLS
  const errors = card.erroredToolCalls.value
  return (
    <article
      aria-label={title}
      data-selected={selected || undefined}
      className={`flex cursor-pointer items-start rounded-panel border bg-panel py-3 pr-4 pl-1 transition-[border-color] duration-(--duration-state) hover:border-accent ${
        selected ? 'border-accent' : 'border-rule'
      }`}
      onClick={(e) => {
        // Nested controls (the checkbox, the title, a certainty tooltip) handle their own clicks; selecting text is not opening.
        const control = (e.target as Element).closest('button, a, input, label, [tabindex]')
        if (control && e.currentTarget.contains(control)) return
        if (window.getSelection()?.toString()) return
        onOpen(card.sessionId)
      }}
    >
      <label className="flex-none cursor-pointer px-3 pt-0.5 pb-3">
        <input
          type="checkbox"
          aria-label={`Select ${title}`}
          className="size-4 cursor-pointer accent-accent"
          checked={selected}
          onChange={(e) => onSelect(card.sessionId, e.target.checked)}
        />
      </label>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="m-0 text-base font-bold">
            <button
              type="button"
              className="cursor-pointer text-left font-bold text-ink hover:text-accent-strong hover:underline"
              onClick={() => onOpen(card.sessionId)}
            >
              {title}
            </button>{' '}
            <span className="text-sm font-normal text-ink-muted">· {card.project}</span>
          </h2>
          <p className="m-0 flex flex-wrap items-baseline gap-x-2 tabular-nums">
            {card.cost.value === null ? (
              <Unavailable reason={card.cost.reason} />
            ) : (
              <b>≈ {formatUsd(card.cost.value)}</b>
            )}
            <CertaintyMark
              label="estimated"
              rule="Cost from token counts at API list prices, subagents included. Not a bill."
            />
            {card.cost.value !== null && card.cost.uncostedMessages > 0 ? (
              <span className="text-xs text-ink-muted">
                partial: {formatCount(card.cost.uncostedMessages)} unpriced{' '}
                {card.cost.uncostedMessages === 1 ? 'response' : 'responses'} left out
              </span>
            ) : null}
            <span className="text-ink-muted">
              ·{' '}
              {card.totalTokens.value === null ? (
                <Unavailable reason={card.totalTokens.reason} />
              ) : (
                `${formatTokens(card.totalTokens.value, true)} tokens`
              )}
            </span>
          </p>
        </div>
        <p className="m-0 text-sm text-ink-muted tabular-nums">
          {card.startedAt ? formatDateTime(card.startedAt) : 'Start time not recorded'} ·{' '}
          {card.durationMs.value === null ? (
            <Unavailable reason={card.durationMs.reason} />
          ) : (
            formatDuration(card.durationMs.value)
          )}{' '}
          ·{' '}
          {errors === null ? (
            <>
              errored tool calls <Unavailable reason={card.erroredToolCalls.reason} />
            </>
          ) : (
            `${formatCount(errors)} errored tool ${errors === 1 ? 'call' : 'calls'}`
          )}
        </p>
        {card.skills.length > 0 ? (
          <ul
            aria-label="Skills used"
            className="m-0 flex list-none flex-wrap items-center gap-1 p-0"
          >
            {card.skills.slice(0, MAX_SKILLS).map((s) => (
              <li
                key={s}
                className="rounded-[4px] bg-accent-soft px-1.5 py-px text-2xs font-semibold text-accent-strong"
              >
                {s}
              </li>
            ))}
            {extraSkills > 0 ? (
              <li className="text-xs text-ink-muted" aria-label={`and ${extraSkills} more`}>
                +{extraSkills}
              </li>
            ) : null}
          </ul>
        ) : null}
        <p className="m-0 text-sm">
          {card.rating === null ? (
            <span className="text-ink-muted">Not rated</span>
          ) : (
            <b>Rated {card.rating} of 5</b>
          )}
          {card.task ? (
            <span className="text-ink-muted">
              {' '}
              · Task <b className="text-ink">{card.task}</b>
            </span>
          ) : null}
        </p>
        {card.taskTypes.length + card.tags.length > 0 ? (
          <ul
            aria-label="Task types and tags"
            className="m-0 flex list-none flex-wrap items-center gap-1 p-0"
          >
            {card.taskTypes.map((t) => (
              <li
                key={`type:${t}`}
                className="rounded-[4px] bg-violet-soft px-1.5 py-px text-2xs font-semibold text-on-violet-soft"
              >
                <span className="sr-only">Task type </span>
                {t}
              </li>
            ))}
            {card.tags.map((t) => (
              <li
                key={`tag:${t}`}
                className="rounded-[4px] border border-rule px-1.5 py-px text-2xs font-semibold text-ink"
              >
                <span className="sr-only">Tag </span>#{t}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="m-0 text-sm text-ink-muted">
          Main branch: {card.gitBranch ? <code>{card.gitBranch}</code> : <span>not available</span>}
        </p>
      </div>
    </article>
  )
}
