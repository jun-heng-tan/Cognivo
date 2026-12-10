import type { ReactNode } from 'react'
import type { Figure as Fig } from '../../../../../shared/ipc-contract'
import { NOT_AVAILABLE, formatCount, reasonText } from '../../../lib/format'

export const COST_RULE =
  'Cost from token counts at API list prices, subagents included. Not a bill.'
export const TOKEN_RULE =
  'Token counts as recorded in your Claude Code history, subagents included.'

/** A figure as text, or "Not available" with the reason. Never 0 for unknown. */
export function Value({
  f,
  show
}: {
  f: Fig<number>
  show: (n: number) => string
}): React.JSX.Element {
  if (f.value !== null) return <>{show(f.value)}</>
  const why = reasonText(f.reason)
  return (
    <span className="text-ink-muted">
      {NOT_AVAILABLE}
      {why ? ` (${why})` : null}
    </span>
  )
}

export const plural = (n: number, one: string, many: string): string =>
  `${formatCount(n)} ${n === 1 ? one : many}`

export function Row({
  label,
  children
}: {
  label: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <tr className="border-b border-rule last:border-b-0">
      <th
        scope="row"
        className="w-36 py-2 pr-3 text-left align-top text-sm font-normal text-ink-muted"
      >
        {label}
      </th>
      <td className="py-2 text-sm">{children}</td>
    </tr>
  )
}

/** One line in place of an empty table or list. */
export function Empty({ children }: { children: ReactNode }): React.JSX.Element {
  return <p className="m-0 text-sm text-ink-muted">{children}</p>
}
