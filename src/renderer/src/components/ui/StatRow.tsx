import type { ReactNode } from 'react'

export interface StatRowProps {
  label: string
  children: ReactNode
}

/** A row of related Figures, spaced with --space-6 gaps. */
export function StatRow({ label, children }: StatRowProps): React.JSX.Element {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-6">
      {children}
    </div>
  )
}
