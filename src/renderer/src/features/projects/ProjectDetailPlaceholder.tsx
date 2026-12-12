import { useEffect, type ReactNode } from 'react'
import { PageHeader } from '../../components/layout/PageHeader'
import { BackButton } from '../../components/ui/BackButton'
import { EmptyState } from '../../components/ui/EmptyState'
import { Panel } from '../../components/ui/Panel'

/** Stands in for the project detail until it is built (Projects Phase 4). */
export function ProjectDetailPlaceholder({
  name,
  period,
  onBack
}: {
  name: string
  period: ReactNode
  onBack: () => void
}): React.JSX.Element {
  // Opening moves focus to the project's heading, as a page change does.
  useEffect(() => {
    document.querySelector<HTMLElement>('main h1')?.focus()
  }, [name])
  return (
    <>
      <BackButton to="Projects" onClick={onBack} />
      <PageHeader title={name}>{period}</PageHeader>
      <Panel>
        <EmptyState title="Project detail is not built yet">
          This page will show the project&apos;s cost over time, breakdowns and sessions.
        </EmptyState>
      </Panel>
    </>
  )
}
