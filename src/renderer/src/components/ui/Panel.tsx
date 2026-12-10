import type { ReactNode } from 'react'

export interface PanelProps {
  title?: string
  headingLevel?: 2 | 3 | 4
  /** Optional note or control on the right of the heading. */
  aside?: ReactNode
  /** `danger` tints the border for destructive actions. */
  tone?: 'default' | 'danger'
  children: ReactNode
}

export function Panel({
  title,
  headingLevel = 2,
  aside,
  tone = 'default',
  children
}: PanelProps): React.JSX.Element {
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4'
  return (
    <section
      className={`rounded-panel border bg-panel p-4 ${tone === 'danger' ? 'border-bad/40' : 'border-rule'}`}
      aria-label={title}
    >
      {title ? (
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
          <Heading className="m-0 text-md font-bold">{title}</Heading>
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  )
}
