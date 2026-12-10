import { EmptyState } from './EmptyState'

export interface ThinDataNoticeProps {
  /** Says what is needed before this can be shown, for example "at least 10 rated sessions". */
  needed: string
  title?: string
  headingLevel?: 2 | 3
}

/** The withhold state for a pattern, comparison, or forecast that lacks enough data. */
export function ThinDataNotice({
  needed,
  title = 'Not enough data',
  headingLevel = 3
}: ThinDataNoticeProps): React.JSX.Element {
  return (
    <div className="rounded-small border-l-3 border-l-rule bg-neutral-soft p-3 text-on-neutral-soft">
      <EmptyState title={title} headingLevel={headingLevel}>
        This needs {needed} before it can be shown.
      </EmptyState>
    </div>
  )
}
