import type { ReactNode } from 'react'
import { EmptyState } from './EmptyState'
import { Panel } from './Panel'

export interface NotAvailableYetProps {
  /** The panel heading, for example "Prompt patterns". */
  title: string
  /** Why it is not available and what will change that. */
  children: ReactNode
}

/** A placeholder panel for a feature that has no data source yet. Reuses EmptyState. */
export function NotAvailableYet({ title, children }: NotAvailableYetProps): React.JSX.Element {
  return (
    <Panel title={title}>
      <EmptyState title="Not available yet" headingLevel={3}>
        {children}
      </EmptyState>
    </Panel>
  )
}
