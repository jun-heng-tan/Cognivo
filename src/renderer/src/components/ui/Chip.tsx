import type { ComponentPropsWithRef, ReactNode } from 'react'

export interface ChipProps extends Omit<
  ComponentPropsWithRef<'button'>,
  'className' | 'children' | 'role'
> {
  selected: boolean
  /** `toggle` (default) uses aria-pressed. `radio` is for a single-choice group such as SegmentedControl. */
  semantics?: 'toggle' | 'radio'
  children: ReactNode
}

export function Chip({
  selected,
  semantics = 'toggle',
  type = 'button',
  children,
  ...rest
}: ChipProps): React.JSX.Element {
  const a11y =
    semantics === 'radio'
      ? { role: 'radio' as const, 'aria-checked': selected }
      : { 'aria-pressed': selected }
  return (
    <button
      type={type}
      className={`cursor-pointer rounded-pill border px-3 py-1 text-sm transition-[background-color] duration-(--duration-state) hover:bg-accent-soft ${
        selected
          ? 'border-accent bg-accent-soft font-semibold text-accent-strong'
          : 'border-rule bg-panel text-ink'
      }`}
      {...a11y}
      {...rest}
    >
      {children}
    </button>
  )
}

export interface ChipGroupProps {
  label: string
  children: ReactNode
}

/** A row of toggle Chips for multi-select filters. */
export function ChipGroup({ label, children }: ChipGroupProps): React.JSX.Element {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {children}
    </div>
  )
}
