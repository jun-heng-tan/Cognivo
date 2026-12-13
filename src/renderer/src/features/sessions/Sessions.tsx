import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BulkUpdateDone, SessionCard as Card } from '@shared/ipc-contract'
import { PageHeader } from '../../components/layout/PageHeader'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { Pagination } from '../../components/ui/Pagination'
import { SelectionBar } from '../../components/ui/SelectionBar'
import { Toast, type ToastMessage } from '../../components/ui/Toast'
import { formatCount } from '../../lib/format'
import { sessionsText } from '../../components/domain/label-kinds'
import { AppliedFilters } from './AppliedFilters'
import { SessionCard } from './SessionCard'
import { SessionFilters } from './SessionFilters'
import { BulkEditDialog } from './bulk/BulkEditDialog'
import { createdAndPruned } from './bulk/review'
import { SessionDetail } from './detail/SessionDetail'
import { useSessionList } from './useSessionList'
import { activeFilterCount, type SessionsStore } from './useSessionsState'

const SEARCH_DEBOUNCE_MS = 250
const NO_OPTIONS = { projects: [], models: [], tasks: [], tags: [], taskTypes: [] }

export interface SessionsProps {
  store: SessionsStore
  /** Bumped by the caller when a sync finishes. */
  refreshKey: number
  /** Page actions, for example the SyncButton. */
  actions?: ReactNode
  /** False until consent is granted: the list is not requested. */
  enabled: boolean
  canSync: boolean
  onSync: () => void
  /** Called when main reports that consent is missing. */
  onNoConsent?: () => void
}

/** The Sessions list (every imported session, 10 per page, newest first) and, when one is open, its detail. */
export function Sessions({
  store,
  refreshKey,
  actions,
  enabled,
  canSync,
  onSync,
  onNoConsent
}: SessionsProps): React.JSX.Element {
  const { query, update, setPage, clearFilters, openSessionId, openSession, closeSession } = store
  const { selectedIds, setSelected, applyLabelChange } = store
  // The cards being bulk edited, as they were when the dialog opened; null when it is closed.
  const [bulk, setBulk] = useState<Card[] | null>(null)
  const [toast, setToast] = useState<ToastMessage | null>(null)
  // Saved labels change titles, projects and options on the cards: count saves to refetch the list.
  const [saves, setSaves] = useState(0)
  const { data, loading, failed, noConsent, retry } = useSessionList(
    query,
    refreshKey + saves,
    enabled
  )

  // The box updates at once; the query follows after a short pause in typing. Only this box
  // changes query.search, so the box never needs to be synced back from it.
  const [search, setSearch] = useState(query.search)
  useEffect(() => {
    if (search === query.search) return
    const t = setTimeout(() => update({ search }), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [search, query.search, update])

  useEffect(() => {
    if (noConsent) onNoConsent?.()
  }, [noConsent, onNoConsent])

  // A sync can move sessions off this page: only those still on it stay selected.
  useEffect(() => {
    if (!data || loading) return
    const here = selectedIds.filter((id) => data.items.some((c) => c.sessionId === id))
    if (here.length !== selectedIds.length) setSelected(here)
  }, [data, loading, selectedIds, setSelected])

  // Back from a session returns focus to the list heading.
  const wasOpen = useRef(openSessionId !== null)
  useEffect(() => {
    if (wasOpen.current && openSessionId === null)
      document.querySelector<HTMLElement>('main h1')?.focus()
    wasOpen.current = openSessionId !== null
  }, [openSessionId])

  function bulkSaved(done: BulkUpdateDone): void {
    setBulk(null)
    setSelected([])
    for (const p of done.pruned) applyLabelChange(p.kind, p.name, null)
    setSaves((n) => n + 1)
    setToast({ title: `Updated ${sessionsText(done.sessions)}`, detail: createdAndPruned(done) })
  }

  function clearEverything(): void {
    setSearch('')
    update({ search: '' })
    clearFilters()
  }

  const header = (
    <PageHeader
      title="Sessions"
      description="Claude Code sessions only. Find any session and see what happened."
      actions={actions}
    />
  )
  if (!enabled) return header
  if (openSessionId !== null)
    return (
      <SessionDetail
        sessionId={openSessionId}
        refreshKey={refreshKey}
        tab={store.detailTab}
        onTab={store.setDetailTab}
        turns={{
          view: store.turnsView,
          onView: store.setTurnsView,
          filters: store.callFilters,
          onFilters: store.setCallFilters,
          turnFilters: store.turnFilters,
          onTurnFilters: store.setTurnFilters,
          sort: store.callSort,
          onSort: store.setCallSort
        }}
        onShowCalls={store.showCalls}
        onBack={closeSession}
        onSaved={() => setSaves((n) => n + 1)}
        onNoConsent={onNoConsent}
      />
    )

  const selected = data?.items.filter((c) => selectedIds.includes(c.sessionId)) ?? []
  const filtered = activeFilterCount(query) > 0 || query.search.trim() !== ''
  const first = data ? (data.page - 1) * data.pageSize + 1 : 0
  const last = data ? first + data.items.length - 1 : 0

  let body: ReactNode
  if (!data) {
    if (noConsent)
      body = <Banner tone="info">Your sessions are hidden until consent is granted.</Banner>
    else if (failed)
      body = (
        <Banner
          tone="error"
          action={
            <Button onClick={retry} disabled={loading}>
              Try again
            </Button>
          }
        >
          The sessions could not be loaded. Choose Try again.
        </Banner>
      )
    else
      body = (
        <p className="m-0 text-ink-muted" aria-busy="true">
          Loading your sessions
        </p>
      )
  } else if (data.total === 0 && !filtered) {
    body = (
      <EmptyState
        title="No sessions yet"
        action={
          <Button variant="primary" disabled={!canSync} onClick={onSync}>
            Sync now
          </Button>
        }
      >
        Your Claude Code sessions appear here after a sync, with their cost, tokens and errored tool
        calls.
      </EmptyState>
    )
  } else {
    body = (
      <>
        {failed ? (
          <Banner
            tone="error"
            action={
              <Button onClick={retry} disabled={loading}>
                Try again
              </Button>
            }
          >
            The latest results could not be loaded. Choose Try again.
          </Banner>
        ) : null}
        <p className="m-0 text-sm text-ink-muted" aria-live="polite">
          {data.total === 0
            ? 'No sessions match.'
            : `Showing ${formatCount(first)}–${formatCount(last)} of ${formatCount(data.total)} ${
                data.total === 1 ? 'session' : 'sessions'
              }`}{' '}
          · Subagent runs are not listed. Their cost is in the parent session.
        </p>
        {data.total === 0 ? (
          <div className="rounded-panel border border-rule bg-panel px-4 py-3">
            <EmptyState
              title="No sessions match these filters"
              headingLevel={3}
              action={<Button onClick={clearEverything}>Clear search and filters</Button>}
            >
              Change or clear the search and filters to see more sessions.
            </EmptyState>
          </div>
        ) : (
          <>
            <SelectionBar
              count={selected.length}
              total={data.items.length}
              onAll={(on) => setSelected(on ? data.items.map((c) => c.sessionId) : [])}
              onClear={() => setSelected([])}
              actions={
                <Button variant="primary" onClick={() => setBulk(selected)}>
                  Edit labels…
                </Button>
              }
            />
            <div className="flex flex-col gap-2.5" aria-busy={loading}>
              {data.items.map((c) => (
                <SessionCard
                  key={c.sessionId}
                  card={c}
                  selected={selectedIds.includes(c.sessionId)}
                  onSelect={(id, on) =>
                    setSelected(on ? [...selectedIds, id] : selectedIds.filter((x) => x !== id))
                  }
                  onOpen={openSession}
                />
              ))}
            </div>
          </>
        )}
        {data.total > 0 ? (
          <Pagination
            page={data.page}
            pageCount={data.pageCount}
            pageSize={data.pageSize}
            previousLabel="Newer"
            nextLabel="Older"
            disabled={loading}
            onPage={setPage}
          />
        ) : null}
        <p className="m-0 text-sm text-ink-muted">
          Sessions still running appear after the next sync with data so far, and fill in on later
          syncs. Cards never show conversation text.
        </p>
      </>
    )
  }

  return (
    <>
      {header}
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          type="search"
          aria-label="Search sessions"
          placeholder="Search title, project, task, tags or note"
          className="min-h-(--control-height) min-w-[240px] flex-1 rounded-control border border-control-border bg-panel px-3 py-2 text-ink"
          value={search}
          maxLength={200}
          onChange={(e) => setSearch(e.target.value)}
        />
        <SessionFilters
          query={query}
          options={data?.options ?? NO_OPTIONS}
          total={data && !loading ? data.total : null}
          onChange={update}
          onClear={clearFilters}
        />
      </div>
      <AppliedFilters query={query} onChange={update} onClear={clearFilters} />
      {body}
      {bulk ? (
        <BulkEditDialog
          cards={bulk}
          onClose={() => setBulk(null)}
          onSaved={bulkSaved}
          onNoConsent={onNoConsent}
        />
      ) : null}
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </>
  )
}
