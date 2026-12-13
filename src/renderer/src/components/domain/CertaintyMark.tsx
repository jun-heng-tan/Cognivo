import type { CertaintyLabel } from '@shared/ipc-contract'
import { Tooltip } from '../ui/Tooltip'

export type Certainty = CertaintyLabel

const TONE = {
  measured: 'text-ok',
  estimated: 'text-accent',
  inferred: 'text-series-4'
} as const

export interface CertaintyMarkProps {
  label: Certainty
  /** The rule used to reach the value; shown in a tooltip on hover and focus. */
  rule?: string
}

function Shape({ label }: { label: Certainty }): React.JSX.Element {
  const solid = { fill: 'currentColor', stroke: 'none' }
  const line = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const
  }
  let shape: React.JSX.Element
  switch (label) {
    case 'measured':
      shape = <circle cx="8" cy="8" r="5.5" {...solid} />
      break
    case 'estimated':
      shape = <path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" {...solid} />
      break
    default:
      shape = <circle cx="8" cy="8" r="5.5" {...line} strokeDasharray="3 2.5" />
  }
  return (
    <svg
      className="size-(--mark-size) flex-none"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      {shape}
    </svg>
  )
}

export function CertaintyMark({ label, rule }: CertaintyMarkProps): React.JSX.Element {
  const pill = `inline-flex items-center gap-(--mark-gap) rounded-pill border border-current px-2 py-px align-[1px] text-2xs leading-ui font-semibold whitespace-nowrap ${TONE[label]}`
  const content = (
    <>
      <Shape label={label} />
      <span className="first-letter:uppercase">{label}</span>
    </>
  )
  if (!rule) return <span className={pill}>{content}</span>
  return (
    <Tooltip tip={rule} className={`${pill} cursor-help`}>
      {content}
    </Tooltip>
  )
}
