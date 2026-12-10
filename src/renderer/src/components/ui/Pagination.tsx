import { Button } from './Button'

export interface PaginationProps {
  page: number
  pageCount: number
  pageSize: number
  onPage: (page: number) => void
  /** Label for the button to the previous page; lists sorted newest first say "Newer". */
  previousLabel?: string
  nextLabel?: string
  disabled?: boolean
}

/** Previous and next page buttons around "Page x of y". Buttons are disabled at the ends. */
export function Pagination({
  page,
  pageCount,
  pageSize,
  onPage,
  previousLabel = 'Previous',
  nextLabel = 'Next',
  disabled = false
}: PaginationProps): React.JSX.Element {
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-3">
      <Button disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>
        ← {previousLabel}
      </Button>
      <span className="text-sm text-ink-muted" aria-live="polite">
        Page {page} of {pageCount} · {pageSize} per page
      </span>
      <Button disabled={disabled || page >= pageCount} onClick={() => onPage(page + 1)}>
        {nextLabel} →
      </Button>
    </nav>
  )
}
