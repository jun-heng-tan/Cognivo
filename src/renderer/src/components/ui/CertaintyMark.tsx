import { useId } from 'react'
import type { CertaintyLabel } from '../../../../shared/ipc-contract'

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
  const id = useId()
  const pill = `inline-flex items-center gap-(--mark-gap) rounded-pill border border-current px-2 py-px align-[1px] text-2xs leading-ui font-semibold whitespace-nowrap ${TONE[label]}`
  const content = (
    <>
      <Shape label={label} />
      <span className="first-letter:uppercase">{label}</span>
    </>
  )
  if (!rule) return <span className={pill}>{content}</span>
  return (
    <span className="group relative inline-flex align-[1px]">
      <span className={`${pill} cursor-help`} tabIndex={0} aria-describedby={id}>
        {content}
      </span>
      <span
        role="tooltip"
        id={id}
        className="pointer-events-none invisible absolute right-0 bottom-full z-10 mb-1 w-max max-w-xs rounded-panel border border-rule bg-tooltip/85 px-2 py-1 text-xs font-normal whitespace-normal text-tooltip-ink opacity-0 shadow-overlay group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100 motion-safe:transition-opacity"
      >
        {rule}
      </span>
    </span>
  )
}
