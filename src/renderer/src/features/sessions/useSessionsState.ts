import { useCallback, useMemo, useState } from 'react'
import type {
  CallSort,
  LabelKind,
  SessionListQuery,
  TurnFilters
} from '../../../../shared/ipc-contract'
import { NO_TURN_FILTERS } from '../../../../shared/turn-filter'

export type SessionsFilters = Omit<SessionListQuery, 'page'>

export const DEFAULT_SESSIONS_QUERY: SessionListQuery = {
  page: 1,
  sort: 'start',
  search: '',
  projects: [],
  models: [],
  taskTypes: [],
  tasks: [],
  tags: [],
  rating: null,
  from: null,
  to: null
}

const FILTER_OF = {
  project: 'projects',
  taskType: 'taskTypes',
  task: 'tasks',
  tag: 'tags'
} as const satisfies Record<LabelKind, keyof SessionListQuery>

/** The query after a label was renamed, or removed (`to` is null): a filter on it follows. */
export function followLabelChange(
  q: SessionListQuery,
  kind: LabelKind,
  from: string,
  to: string | null
): SessionListQuery {
  const key = FILTER_OF[kind]
  const is = (n: string): boolean => n.toLowerCase() === from.toLowerCase()
  if (!q[key].some(is)) return q
  const next = q[key].flatMap((n) => (is(n) ? (to === null ? [] : [to]) : [n]))
  return { ...q, [key]: next, page: 1 }
}

export type DetailTab = 'overview' | 'turns'

export type TurnsView = 'turns' | 'calls'

/** The Calls view filters; they combine with AND, and `tools` matches any of its names. */
export interface CallFilters {
  errors: boolean
  subagents: boolean
  rejected: boolean
  tools: string[]
}

export const NO_CALL_FILTERS: CallFilters = {
  errors: false,
  subagents: false,
  rejected: false,
  tools: []
}

export const DEFAULT_CALL_SORT: CallSort = { by: 'time', dir: 'asc' }

export interface SessionsStore {
  query: SessionListQuery
  /** The session whose detail is open; null shows the list. */
  openSessionId: string | null
  /** Kept when moving between sessions and back to the list. */
  detailTab: DetailTab
  /** The Turns tab's Turns | Calls switch. Kept like the tab. */
  turnsView: TurnsView
  callFilters: CallFilters
  /** The Turns view filters. Kept across sessions like `callFilters`. */
  turnFilters: TurnFilters
  callSort: CallSort
  /** Sessions ticked on the current page. Cleared by any list change; kept while a detail is open. */
  selectedIds: readonly string[]
  setSelected: (ids: readonly string[]) => void
  openSession: (sessionId: string) => void
  closeSession: () => void
  setDetailTab: (tab: DetailTab) => void
  setTurnsView: (view: TurnsView) => void
  setCallFilters: (filters: CallFilters) => void
  setTurnFilters: (filters: TurnFilters) => void
  setCallSort: (sort: CallSort) => void
  /** Opens the Calls view on the Turns tab with these filters (the tool list is cleared). */
  showCalls: (filters: Partial<Omit<CallFilters, 'tools'>>) => void
  /** Changes filters, sort or search and goes back to page 1. */
  update: (patch: Partial<SessionsFilters>) => void
  setPage: (page: number) => void
  /** A label was renamed, or removed (`to` is null): filters on it follow. */
  applyLabelChange: (kind: LabelKind, from: string, to: string | null) => void
  /** Resets filters and sort; keeps the search text. */
  clearFilters: () => void
}

/**
 * The Sessions list and detail state. Owned by the shell so filters, sort, search, page and the
 * detail tab survive leaving the page and coming back. In memory only.
 */
export function useSessionsState(): SessionsStore {
  const [query, setQuery] = useState<SessionListQuery>(DEFAULT_SESSIONS_QUERY)
  const [openSessionId, setOpenSessionId] = useState<string | null>(null)
  const [detailTab, setDetailTab] = useState<DetailTab>('overview')
  const [turnsView, setTurnsView] = useState<TurnsView>('turns')
  const [callFilters, setCallFilters] = useState<CallFilters>(NO_CALL_FILTERS)
  const [turnFilters, setTurnFilters] = useState<TurnFilters>(NO_TURN_FILTERS)
  const [callSort, setCallSort] = useState<CallSort>(DEFAULT_CALL_SORT)
  const [selectedIds, setSelected] = useState<readonly string[]>([])
  const openSession = useCallback((id: string) => setOpenSessionId(id), [])
  const closeSession = useCallback(() => setOpenSessionId(null), [])
  const update = useCallback((patch: Partial<SessionsFilters>) => {
    setSelected([])
    setQuery((q) => ({ ...q, ...patch, page: 1 }))
  }, [])
  const setPage = useCallback((page: number) => {
    setSelected([])
    setQuery((q) => ({ ...q, page }))
  }, [])
  const applyLabelChange = useCallback(
    (kind: LabelKind, from: string, to: string | null) =>
      setQuery((q) => followLabelChange(q, kind, from, to)),
    []
  )
  const showCalls = useCallback((filters: Partial<Omit<CallFilters, 'tools'>>) => {
    setDetailTab('turns')
    setTurnsView('calls')
    setCallFilters({ ...NO_CALL_FILTERS, ...filters })
  }, [])
  const clearFilters = useCallback(() => {
    setSelected([])
    setQuery((q) => ({ ...DEFAULT_SESSIONS_QUERY, search: q.search }))
  }, [])
  return useMemo(
    () => ({
      query,
      update,
      setPage,
      applyLabelChange,
      clearFilters,
      openSessionId,
      detailTab,
      turnsView,
      callFilters,
      turnFilters,
      callSort,
      selectedIds,
      setSelected,
      openSession,
      closeSession,
      setDetailTab,
      setTurnsView,
      setCallFilters,
      setTurnFilters,
      setCallSort,
      showCalls
    }),
    [
      query,
      update,
      setPage,
      applyLabelChange,
      clearFilters,
      openSessionId,
      detailTab,
      turnsView,
      callFilters,
      turnFilters,
      callSort,
      selectedIds,
      openSession,
      closeSession,
      showCalls
    ]
  )
}

/** Number of filters applied (sort and search are not filters). */
export function activeFilterCount(q: SessionListQuery): number {
  return (
    q.projects.length +
    q.models.length +
    q.taskTypes.length +
    q.tasks.length +
    q.tags.length +
    (q.rating !== null ? 1 : 0) +
    (q.from !== null || q.to !== null ? 1 : 0)
  )
}
