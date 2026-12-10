import type { ButtonHTMLAttributes, ReactNode } from 'react'

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'className' | 'children' | 'aria-label'
> {
  /** The accessible name. Also the tooltip. Icon-only actions always need one. */
  label: string
  /** The icon, drawn with `currentColor` and `aria-hidden`. */
  children: ReactNode
}

export function IconButton({
  label,
  type = 'button',
  children,
  ...rest
}: IconButtonProps): React.JSX.Element {
  return (
    <button
      type={type}
      className="inline-flex size-(--control-height) flex-none cursor-pointer items-center justify-center rounded-control border border-transparent bg-transparent p-0 text-ink-muted hover:bg-accent-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
      aria-label={label}
      title={label}
      {...rest}
    >
      {children}
    </button>
  )
}

/** An X, for closing dialogs. */
export function CloseIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  )
}
