import type { ReactNode } from 'react'

export interface PageHeaderProps {
  title: string
  /** One muted line saying what the page is for. */
  description?: string
  /** Page actions, for example a SyncButton. */
  actions?: ReactNode
  /** A filter row (period chips) shown below the bar. */
  children?: ReactNode
}

export function PageHeader({
  title,
  description,
  actions,
  children
}: PageHeaderProps): React.JSX.Element {
  return (
    <header className="mb-4 flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 tabIndex={-1}>{title}</h1>
          {description ? (
            <p className="mt-1 mb-0 max-w-(--measure) text-ink-muted">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex-none">{actions}</div> : null}
      </div>
      {children}
    </header>
  )
}
