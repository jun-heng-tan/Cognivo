import type { ReactNode } from 'react'

export interface EmptyStateProps {
  title: string
  /** Says what this screen will show. */
  children: ReactNode
  /** The one action to take. */
  action?: ReactNode
  headingLevel?: 2 | 3
}

export function EmptyState({
  title,
  children,
  action,
  headingLevel = 2
}: EmptyStateProps): React.JSX.Element {
  const Heading = `h${headingLevel}` as 'h2' | 'h3'
  return (
    <div className="flex flex-col items-start gap-2 py-4">
      <Heading className="m-0 text-md font-bold">{title}</Heading>
      <p className="m-0 max-w-(--measure) text-ink-muted">{children}</p>
      {action ? <div>{action}</div> : null}
    </div>
  )
}
