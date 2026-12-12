import { useId, type ReactNode } from 'react'

const ALIGN = { start: 'left-0', end: 'right-0' } as const

export interface TooltipProps {
  /** The text shown on hover and keyboard focus. */
  tip: string
  /** The trigger's content. */
  children: ReactNode
  /** Which edge of the trigger the tip lines up with. */
  align?: 'start' | 'end'
  /** Classes for the trigger (focusable span). Defaults to a help cursor only. */
  className?: string
}

/**
 * A short explanation on hover and keyboard focus: a focusable trigger described by a translucent dark
 * tip above it. Never a click-to-expand disclosure. Used by CertaintyMark and table cells.
 */
export function Tooltip({
  tip,
  children,
  align = 'end',
  className = 'cursor-help'
}: TooltipProps): React.JSX.Element {
  const id = useId()
  return (
    <span className="group relative inline-flex align-[1px]">
      <span className={className} tabIndex={0} aria-describedby={id}>
        {children}
      </span>
      <span
        role="tooltip"
        id={id}
        className={`pointer-events-none invisible absolute ${ALIGN[align]} bottom-full z-10 mb-1 w-max max-w-xs rounded-panel border border-rule bg-tooltip/85 px-2 py-1 text-left text-xs font-normal whitespace-normal text-tooltip-ink opacity-0 shadow-overlay group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100 motion-safe:transition-opacity`}
      >
        {tip}
      </span>
    </span>
  )
}
