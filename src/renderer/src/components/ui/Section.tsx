import type { ReactNode } from 'react'

export interface SectionProps {
  title: string
  description?: string
  headingLevel?: 2 | 3
  children?: ReactNode
}

export function Section({
  title,
  description,
  headingLevel = 2,
  children
}: SectionProps): React.JSX.Element {
  const Heading = `h${headingLevel}` as 'h2' | 'h3'
  return (
    <section className="flex flex-col gap-3">
      <Heading className="m-0 text-md font-bold">{title}</Heading>
      {description ? <p className="m-0 max-w-(--measure) text-ink-muted">{description}</p> : null}
      {children}
    </section>
  )
}
