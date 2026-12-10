import { Highlight } from './Highlight'

const TONE = {
  plain: '',
  old: 'bg-bad-soft',
  new: 'bg-ok-soft',
  error: 'bg-bad-soft'
} as const

export interface CodeBlockProps {
  /** A small caption above the block, for example "old_string" or "Result". */
  label?: string
  tone?: keyof typeof TONE
  text: string
  /** Highlights matches of this text. */
  query?: string
  /** Shows only this many lines until `expanded`; a button reveals the rest. */
  maxLines?: number
  /** Controlled, so the choice survives a virtualised row being remounted. */
  expanded?: boolean
  onExpand?: () => void
}

/** Monospace text that keeps its line breaks: file edits, file content and tool results. */
export function CodeBlock({
  label,
  tone = 'plain',
  text,
  query,
  maxLines,
  expanded = false,
  onExpand
}: CodeBlockProps): React.JSX.Element {
  const lines = text.split('\n')
  const hidden = maxLines !== undefined && !expanded ? Math.max(0, lines.length - maxLines) : 0
  const shown = hidden > 0 ? lines.slice(0, maxLines).join('\n') : text
  return (
    <div>
      {label ? (
        <div className="pt-1.5 pb-0.5 text-2xs font-semibold text-ink-muted">{label}</div>
      ) : null}
      <pre
        className={`m-0 border-t border-rule px-2.5 py-1.5 font-mono text-xs leading-normal break-words whitespace-pre-wrap text-ink ${TONE[tone]}`}
      >
        <Highlight text={shown} query={query} />
      </pre>
      {hidden > 0 ? (
        <button
          type="button"
          onClick={onExpand}
          className="w-full cursor-pointer border-t border-rule bg-transparent py-1 text-xs font-semibold text-accent-strong hover:bg-accent-soft"
        >
          Show {hidden} more lines
        </button>
      ) : null}
    </div>
  )
}
