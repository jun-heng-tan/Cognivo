import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
afterEach(cleanup)

import { DataTable } from '@renderer/components/ui/DataTable'

const rows = [
  { id: '1', name: 'a', n: 3 },
  { id: '2', name: 'b', n: 4 }
]

describe('DataTable', () => {
  it('sets aria-sort and reports sort changes', async () => {
    const onSortChange = vi.fn()
    const user = userEvent.setup()
    render(
      <DataTable
        caption="Sessions"
        rows={rows}
        getRowKey={(r) => r.id}
        sort={{ key: 'n', direction: 'ascending' }}
        onSortChange={onSortChange}
        columns={[
          { key: 'name', header: 'Name', render: (r) => r.name },
          { key: 'n', header: 'Count', numeric: true, sortable: true, render: (r) => r.n }
        ]}
      />
    )
    expect(screen.getByRole('columnheader', { name: /Count/ }).getAttribute('aria-sort')).toBe(
      'ascending'
    )
    await user.click(screen.getByRole('button', { name: /Count/ }))
    expect(onSortChange).toHaveBeenCalledWith({ key: 'n', direction: 'descending' })
    expect(screen.getByRole('cell', { name: '3' }).className).toContain('text-right')
  })
  it('opens a row on Enter', async () => {
    const onRowOpen = vi.fn()
    const user = userEvent.setup()
    render(
      <DataTable
        caption="Sessions"
        rows={rows}
        getRowKey={(r) => r.id}
        onRowOpen={onRowOpen}
        columns={[{ key: 'name', header: 'Name', render: (r) => r.name }]}
      />
    )
    await user.tab()
    await user.keyboard('{Enter}')
    expect(onRowOpen).toHaveBeenCalledWith(rows[0])
  })
})
