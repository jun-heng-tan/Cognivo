import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'

// Real controls inside a row handle their own clicks; focusable tooltip triggers do not block opening.
const ROW_CONTROLS = 'button, a, input, select, textarea, label'
const OPENABLE_ROW = 'cursor-pointer hover:bg-accent-soft focus-visible:-outline-offset-3'

const CELL =
  'h-(--row-height) border-b border-rule px-(--row-padding-x) py-(--row-padding-y) align-top text-xs'

export interface DataTableColumn<Row> {
  key: string
  header: string
  numeric?: boolean
  sortable?: boolean
  render: (row: Row) => ReactNode
}

export type SortDirection = 'ascending' | 'descending'

export interface DataTableSort {
  key: string
  direction: SortDirection
}

export interface DataTableProps<Row> {
  caption: string
  columns: readonly DataTableColumn<Row>[]
  rows: readonly Row[]
  getRowKey: (row: Row) => string
  sort?: DataTableSort
  onSortChange?: (sort: DataTableSort) => void
  /** Opens a row on click or Enter. */
  onRowOpen?: (row: Row) => void
  /** Which rows open; all do when omitted. A row that cannot open is not focusable or clickable. */
  canOpen?: (row: Row) => boolean
}

export function DataTable<Row>({
  caption,
  columns,
  rows,
  getRowKey,
  sort,
  onSortChange,
  onRowOpen,
  canOpen
}: DataTableProps<Row>): React.JSX.Element {
  function toggle(key: string): void {
    const direction: SortDirection =
      sort?.key === key && sort.direction === 'ascending' ? 'descending' : 'ascending'
    onSortChange?.({ key, direction })
  }

  // Enter opens only when the row itself has focus, so Enter on a nested control does not also open it.
  function onRowKey(event: KeyboardEvent, row: Row): void {
    if (event.key === 'Enter' && event.target === event.currentTarget) onRowOpen?.(row)
  }

  function onRowClick(event: MouseEvent, row: Row): void {
    const control = (event.target as Element).closest(ROW_CONTROLS)
    if (control && control !== event.currentTarget && event.currentTarget.contains(control)) return
    // Selecting text is not opening.
    if (window.getSelection()?.toString()) return
    onRowOpen?.(row)
  }

  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full border-collapse tabular-nums">
        <caption className="pb-2 text-left text-xs text-ink-muted">{caption}</caption>
        <thead>
          <tr>
            {columns.map((col) => {
              const active = sort?.key === col.key
              return (
                <th
                  key={col.key}
                  scope="col"
                  className={`${CELL} font-semibold text-ink-muted ${col.numeric ? 'text-right' : 'text-left'}`}
                  aria-sort={col.sortable ? (active ? sort.direction : 'none') : undefined}
                >
                  {col.sortable ? (
                    <button
                      type="button"
                      className="cursor-pointer p-0 font-semibold"
                      onClick={() => toggle(col.key)}
                    >
                      {col.header}
                      <span aria-hidden="true">
                        {active ? (sort.direction === 'ascending' ? ' ▲' : ' ▼') : ''}
                      </span>
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const opens = onRowOpen !== undefined && (canOpen?.(row) ?? true)
            return (
              <tr
                key={getRowKey(row)}
                tabIndex={opens ? 0 : undefined}
                className={opens ? OPENABLE_ROW : undefined}
                data-openable={opens || undefined}
                onClick={opens ? (e) => onRowClick(e, row) : undefined}
                onKeyDown={opens ? (e) => onRowKey(e, row) : undefined}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`${CELL} ${col.numeric ? 'text-right' : 'text-left'}`}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
