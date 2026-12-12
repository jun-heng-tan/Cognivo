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

describe('DataTable row opening', () => {
  const columns = [
    { key: 'name', header: 'Name', render: (r: (typeof rows)[number]) => r.name },
    {
      key: 'act',
      header: 'Action',
      render: (r: (typeof rows)[number]) => <button type="button">Edit {r.name}</button>
    }
  ]

  it('opens a row on click, but not from a control inside it', async () => {
    const onRowOpen = vi.fn()
    const user = userEvent.setup()
    render(
      <DataTable
        caption="Projects"
        rows={rows}
        getRowKey={(r) => r.id}
        onRowOpen={onRowOpen}
        columns={columns}
      />
    )
    await user.click(screen.getByRole('cell', { name: 'b' }))
    expect(onRowOpen).toHaveBeenCalledWith(rows[1])
    await user.click(screen.getByRole('button', { name: 'Edit a' }))
    expect(onRowOpen).toHaveBeenCalledTimes(1)
    expect(screen.getAllByRole('row')[1].className).toContain('cursor-pointer')
  })

  it('Enter on a control inside a row does not open the row', async () => {
    const onRowOpen = vi.fn()
    const user = userEvent.setup()
    render(
      <DataTable
        caption="Projects"
        rows={rows}
        getRowKey={(r) => r.id}
        onRowOpen={onRowOpen}
        columns={columns}
      />
    )
    screen.getByRole('button', { name: 'Edit a' }).focus()
    await user.keyboard('{Enter}')
    expect(onRowOpen).not.toHaveBeenCalled()
  })

  it('a row that cannot open is not focusable, clickable or styled as a link', async () => {
    const onRowOpen = vi.fn()
    const user = userEvent.setup()
    render(
      <DataTable
        caption="Projects"
        rows={rows}
        getRowKey={(r) => r.id}
        onRowOpen={onRowOpen}
        canOpen={(r) => r.id === '1'}
        columns={[{ key: 'name', header: 'Name', render: (r) => r.name }]}
      />
    )
    const [, first, second] = screen.getAllByRole('row')
    expect(first.tabIndex).toBe(0)
    expect(second.hasAttribute('tabindex')).toBe(false)
    expect(second.className).not.toContain('cursor-pointer')
    await user.click(screen.getByRole('cell', { name: 'b' }))
    second.focus()
    await user.keyboard('{Enter}')
    expect(onRowOpen).not.toHaveBeenCalled()
    await user.click(screen.getByRole('cell', { name: 'a' }))
    expect(onRowOpen).toHaveBeenCalledWith(rows[0])
  })

  it('rows are not focusable without onRowOpen', () => {
    render(
      <DataTable
        caption="Projects"
        rows={rows}
        getRowKey={(r) => r.id}
        columns={[{ key: 'name', header: 'Name', render: (r) => r.name }]}
      />
    )
    expect(screen.getAllByRole('row')[1].hasAttribute('tabindex')).toBe(false)
  })
})
