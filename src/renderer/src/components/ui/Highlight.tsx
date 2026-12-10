/** Escapes the characters a regular expression treats as syntax. */
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Text with every case-insensitive match of `query` wrapped in a mark. An empty query leaves the text plain.
 * Matching uses a case-insensitive pattern on the text itself, not a lowercased copy, because lowercasing can
 * change a string's length (for example "İ") and the positions would no longer line up.
 */
export function Highlight({ text, query }: { text: string; query?: string }): React.JSX.Element {
  const q = query?.trim()
  if (!q) return <>{text}</>
  // With a capturing group, split puts the matches at the odd positions.
  const parts = text.split(new RegExp(`(${escape(q)})`, 'giu'))
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-[2px] bg-warn-soft px-px text-on-warn-soft">
            {part}
          </mark>
        ) : part ? (
          <span key={i}>{part}</span>
        ) : null
      )}
    </>
  )
}
