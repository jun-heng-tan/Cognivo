import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import type { DashboardSelection, ProjectExportResult } from '@shared/ipc-contract'
import { Projects, useProjectsState } from '@renderer/features/projects'
import {
  idleProjectDetail,
  installApi,
  projectDetail,
  projectPage,
  projectRow,
  unusedProjectDetail
} from '../../helpers/test-api'

let api: ReturnType<typeof installApi>
beforeEach(() => {
  api = installApi('granted')
  api.projects.list.mockResolvedValue({
    ok: true,
    data: projectPage({ rows: [projectRow(), projectRow({ name: 'web' })] })
  })
  api.projects.detail.mockResolvedValue({ ok: true, data: projectDetail() })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const RANGE: DashboardSelection = { range: '30d' }

function Harness({
  open,
  onNoConsent
}: {
  open?: string
  onNoConsent?: () => void
}): React.JSX.Element {
  const store = useProjectsState()
  const { openProjectByName } = store
  useEffect(() => {
    if (open) openProjectByName(open)
  }, [open, openProjectByName])
  return (
    <main tabIndex={-1}>
      <Projects
        store={store}
        range={RANGE}
        onRangeChange={() => undefined}
        period={<span>period control</span>}
        refreshKey={0}
        now={Date.parse('2026-10-31T15:00:00.000Z')}
        enabled
        onRangeLoaded={() => undefined}
        onOpenSources={() => undefined}
        onOpenSessions={() => undefined}
        onOpenSession={() => undefined}
        onNoConsent={onNoConsent}
      />
    </main>
  )
}

const exportButton = (): Promise<HTMLElement> => screen.findByRole('button', { name: 'Export CSV' })

const answer = (r: ProjectExportResult): void => {
  api.projects.export.mockResolvedValue(r)
}

describe('Export on the Projects list', () => {
  it('exports the list for the range and the search, then confirms the file', async () => {
    answer({ ok: true, status: 'saved', path: '/Users/me/Downloads/cognivo-projects-30-days.csv' })
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('web')
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'pay')
    await user.click(await exportButton())
    expect(api.projects.export).toHaveBeenCalledWith({
      kind: 'list',
      selection: RANGE,
      search: 'pay'
    })
    const status = await screen.findByText('Exported projects')
    expect(status.closest('[role="status"]')).toBeTruthy()
    expect(screen.getByText('Saved as cognivo-projects-30-days.csv')).toBeTruthy()
  })

  it('says when the export was cancelled', async () => {
    answer({ ok: true, status: 'cancelled' })
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(await exportButton())
    expect(await screen.findByText('Export cancelled')).toBeTruthy()
    expect(screen.getByText('No file was saved.')).toBeTruthy()
  })

  it('shows an inline error when saving fails, cleared on the next try', async () => {
    api.projects.export.mockRejectedValueOnce(new Error('Export failed'))
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(await exportButton())
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The CSV could not be saved. Choose Export CSV to try again.'
    )
    answer({ ok: true, status: 'cancelled' })
    await user.click(await exportButton())
    await screen.findByText('Export cancelled')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('reports missing consent', async () => {
    answer({ ok: false, error: 'no_consent' })
    const onNoConsent = vi.fn()
    const user = userEvent.setup()
    render(<Harness onNoConsent={onNoConsent} />)
    await user.click(await exportButton())
    await waitFor(() => expect(onNoConsent).toHaveBeenCalled())
  })

  it('is busy while main exports and ignores a second click', async () => {
    let settle: (r: ProjectExportResult) => void = () => undefined
    api.projects.export.mockReturnValue(new Promise((r) => (settle = r)))
    const user = userEvent.setup()
    render(<Harness />)
    const button = await exportButton()
    await user.click(button)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect((button as HTMLButtonElement).disabled).toBe(true)
    await user.click(button)
    expect(api.projects.export).toHaveBeenCalledTimes(1)
    settle({ ok: true, status: 'cancelled' })
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('false'))
  })

  it('is not offered without sessions or when the search matches nothing', async () => {
    api.projects.list.mockResolvedValue({
      ok: true,
      data: projectPage({ hasSessions: false, rows: [] })
    })
    render(<Harness />)
    await screen.findByText('No sessions yet')
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull()
    cleanup()

    api.projects.list.mockResolvedValue({ ok: true, data: projectPage({ rows: [projectRow()] }) })
    const user = userEvent.setup()
    render(<Harness />)
    await exportButton()
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'zzz')
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull()
  })
})

describe('Export on a project', () => {
  it('exports the project for the range and confirms the file', async () => {
    answer({ ok: true, status: 'saved', path: 'C:\\Users\\me\\Downloads\\alpha.csv' })
    const user = userEvent.setup()
    render(<Harness open="payments-api" />)
    await screen.findByRole('tablist', { name: 'Project views' })
    await user.click(await exportButton())
    expect(api.projects.export).toHaveBeenCalledWith({
      kind: 'detail',
      selection: RANGE,
      project: 'payments-api'
    })
    expect(await screen.findByText('Exported sessions of “payments-api”')).toBeTruthy()
    expect(screen.getByText('Saved as alpha.csv')).toBeTruthy()
  })

  it('reloads and says the project no longer exists when main cannot find it', async () => {
    answer({ ok: false, error: 'not_found' })
    const user = userEvent.setup()
    render(<Harness open="payments-api" />)
    await screen.findByRole('tablist', { name: 'Project views' })
    api.projects.detail.mockResolvedValue({ ok: false, error: 'not_found' })
    await user.click(await exportButton())
    expect(await screen.findByText('This project no longer exists')).toBeTruthy()
    expect(api.projects.detail).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull()
  })

  it('is not offered for a project without usage in the range or without sessions', async () => {
    api.projects.detail.mockResolvedValue({ ok: true, data: idleProjectDetail() })
    render(<Harness open="payments-api" />)
    await screen.findByText(/No usage in this period/)
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull()
    cleanup()

    api.projects.detail.mockResolvedValue({ ok: true, data: unusedProjectDetail() })
    render(<Harness open="payments-api" />)
    await screen.findByText('No sessions use this project yet')
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull()
  })
})
