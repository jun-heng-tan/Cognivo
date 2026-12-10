import type { KeyboardEvent, ReactNode } from 'react'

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
  onRowOpen?: (row: Row) => void
}

export function DataTable<Row>({
  caption,
  columns,
  rows,
  getRowKey,
  sort,
  onSortChange,
  onRowOpen
}: DataTableProps<Row>): React.JSX.Element {
  function toggle(key: string): void {
    const direction: SortDirection =
      sort?.key === key && sort.direction === 'ascending' ? 'descending' : 'ascending'
    onSortChange?.({ key, direction })
  }

  function onRowKey(event: KeyboardEvent, row: Row): void {
    if (event.key === 'Enter' && onRowOpen) onRowOpen(row)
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
          {rows.map((row) => (
            <tr
              key={getRowKey(row)}
              tabIndex={onRowOpen ? 0 : undefined}
              onKeyDown={onRowOpen ? (e) => onRowKey(e, row) : undefined}
            >
              {columns.map((col) => (
                <td key={col.key} className={`${CELL} ${col.numeric ? 'text-right' : 'text-left'}`}>
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
