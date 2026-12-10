import type { ComponentPropsWithRef } from 'react'

const BASE =
  'inline-flex min-h-(--control-height) cursor-pointer items-center justify-center gap-2 rounded-control border px-4 py-2 font-semibold transition-[background-color,opacity] duration-(--duration-state) disabled:cursor-default disabled:opacity-60'

const VARIANT = {
  primary:
    'border-accent bg-accent text-accent-ink enabled:hover:border-accent-strong enabled:hover:bg-accent-strong',
  destructive: 'border-bad bg-bad text-accent-ink enabled:hover:brightness-90',
  secondary: 'border-control-border bg-panel text-ink enabled:hover:bg-accent-soft'
} as const

export interface ButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'className'> {
  variant?: 'primary' | 'secondary' | 'destructive'
}

export function Button({
  variant = 'secondary',
  type = 'button',
  ...rest
}: ButtonProps): React.JSX.Element {
  return <button type={type} className={`${BASE} ${VARIANT[variant]}`} {...rest} />
}
