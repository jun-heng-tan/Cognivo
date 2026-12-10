import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  TranscriptMissingReason,
  TurnFigureRow,
  TurnFilters,
  TurnSummary
} from '../../../../../../shared/ipc-contract'
import { isTurnFiltered, matchesTurn } from '../../../../../../shared/turn-filter'
import { ipc } from '../../../../lib/ipc'

/** Turns requested per page. */
export const TURN_PAGE = 100

type ToolCounts = { tool: string; calls: number }[]

/** The file was read: summaries with text previews, paged in from main (filtered there). */
export interface FileTurns {
  mode: 'file'
  turns: TurnSummary[]
  /** Turns that pass the filters, and every turn. */
  matched: number
  total: number
  toolCounts: ToolCounts
  /** A page is on its way, or the last one failed. */
  loadingMore: boolean
  moreFailed: boolean
}

/** The file is missing: stored figures only, filtered here with the same predicate main uses. */
export interface MissingTurns {
  mode: 'missing'
  reason: TranscriptMissingReason
  rows: TurnFigureRow[]
  matched: number
  total: number
  toolCounts: ToolCounts
}

export type TurnListData = FileTurns | MissingTurns

/** While loading, `prev` is the previous result (null at first), so the list does not jump on a new filter. */
export type TurnListState =
  | { status: 'loading'; prev: TurnListData | null }
  | { status: 'failed' }
  | { status: 'ready'; data: TurnListData }

function sumTools(rows: TurnFigureRow[]): ToolCounts {
  const per = new Map<string, number>()
  for (const r of rows) for (const t of r.tools) per.set(t.name, (per.get(t.name) ?? 0) + t.calls)
  return [...per]
    .map(([tool, calls]) => ({ tool, calls }))
    .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool))
}

async function load(sessionId: string, filters: TurnFilters): Promise<TurnListData | null> {
  const r = await ipc.transcript.turns({
    sessionId,
    offset: 0,
    limit: TURN_PAGE,
    ...(isTurnFiltered(filters) ? { filters } : {})
  })
  if (!r.ok) return null
  if (r.data.status === 'ok')
    return {
      mode: 'file',
      turns: r.data.turns,
      matched: r.data.matched,
      total: r.data.total,
      toolCounts: r.data.toolCounts,
      loadingMore: false,
      moreFailed: false
    }
  const reason = r.data.reason
  const f = await ipc.sessions.turnFigures(sessionId)
  if (!f.ok) return null
  // Nothing says which stored turns are slash commands, so that filter is ignored here (TurnList shows it off).
  const kept = { ...filters, slash: false }
  const rows = f.data.rows.filter((row) =>
    matchesTurn(kept, { turnId: row.turnId, kinds: null, figures: row })
  )
  return {
    mode: 'missing',
    reason,
    rows,
    matched: rows.length,
    total: f.data.rows.length,
    toolCounts: sumTools(f.data.rows)
  }
}

/** A turn the list must hold; `index` (its position among the matched turns, when known) sizes the page. */
export interface LoadTarget {
  turnId: string | null
  index?: number
}

interface Waiter {
  target: LoadTarget
  resolve: (loaded: boolean) => void
}

/**
 * Loads the session's turns for these filters (the first page in file mode, every stored row in missing mode) and
 * refetches when any input or refreshKey changes. `loadMore` appends the next page of matches.
 */
export function useTurnList(
  sessionId: string,
  filters: TurnFilters,
  refreshKey: number
): {
  state: TurnListState
  loadMore: () => void
  /** Resolves true once the turn is in the list, false when it cannot be reached or `signal` aborts. */
  ensureLoaded: (target: LoadTarget, signal?: AbortSignal) => Promise<boolean>
} {
  const key = JSON.stringify([sessionId, filters, refreshKey])
  const [settled, setSettled] = useState<{ key: string; state: TurnListState }>({
    key: '',
    state: { status: 'loading', prev: null }
  })
  /** The page being fetched, so a scroll and a click cannot both fire; a reply for an older list cannot clear it. */
  const busy = useRef<object | null>(null)
  useEffect(() => {
    let stale = false
    busy.current = null
    load(sessionId, filters)
      .then((data) => {
        if (!stale)
          setSettled({ key, state: data ? { status: 'ready', data } : { status: 'failed' } })
      })
      .catch(() => {
        if (!stale) setSettled({ key, state: { status: 'failed' } })
      })
    return () => {
      stale = true
    }
    // `key` stands for every input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const current = settled.key === key ? settled.state : null
  const data = current?.status === 'ready' ? current.data : null
  const loadMore = useCallback(
    (limit: number = TURN_PAGE) => {
      if (!data || data.mode !== 'file' || busy.current || data.turns.length >= data.matched) return
      const token = {}
      busy.current = token
      const done = (): void => {
        if (busy.current === token) busy.current = null
      }
      const offset = data.turns.length
      setSettled((s) => patch(s, key, { loadingMore: true, moreFailed: false }))
      ipc.transcript
        .turns({
          sessionId,
          offset,
          limit,
          ...(isTurnFiltered(filters) ? { filters } : {})
        })
        .then((r) => {
          done()
          setSettled((s) =>
            r.ok && r.data.status === 'ok'
              ? append(s, key, offset, r.data.turns, r.data.matched)
              : patch(s, key, { loadingMore: false, moreFailed: true })
          )
        })
        .catch(() => {
          done()
          setSettled((s) => patch(s, key, { loadingMore: false, moreFailed: true }))
        })
    },
    // `key` stands for sessionId, filters and refreshKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, key]
  )

  // Callers waiting for a turn to be in the list. Each change of the list pages on or settles them.
  const waiters = useRef<Waiter[]>([])
  const ensureLoaded = useCallback(
    (target: LoadTarget, signal?: AbortSignal) =>
      new Promise<boolean>((resolve) => {
        if (signal?.aborted) return resolve(false)
        const w: Waiter = { target, resolve }
        waiters.current.push(w)
        // A caller that moved on (another match, session or jump) stops the paging it asked for.
        signal?.addEventListener('abort', () => {
          waiters.current = waiters.current.filter((x) => x !== w)
          resolve(false)
        })
        setSettled((s) => ({ ...s }))
      }),
    []
  )
  useEffect(() => {
    if (waiters.current.length === 0) return
    if (current?.status === 'failed') {
      settleAll(waiters.current.splice(0), false)
      return
    }
    if (!data) return
    let paging = false
    waiters.current = waiters.current.filter((w) => {
      const there =
        data.mode === 'missing'
          ? data.rows.some((r) => r.turnId === w.target.turnId)
          : data.turns.some((t) => t.turnId === w.target.turnId)
      if (there) return (w.resolve(true), false)
      if (data.mode === 'missing' || data.turns.length >= data.matched || data.moreFailed)
        return (w.resolve(false), false)
      if (!data.loadingMore && !paging) {
        // Enough to reach the target when its position is known, else the largest page.
        const need =
          w.target.index !== undefined ? w.target.index + 1 - data.turns.length : MAX_PAGE
        loadMore(Math.min(MAX_PAGE, Math.max(1, need)))
        paging = true
      }
      return true
    })
  })
  useEffect(() => {
    const open = waiters
    return () => settleAll(open.current.splice(0), false)
  }, [])

  if (current) return { state: current, loadMore, ensureLoaded }
  return {
    state: {
      status: 'loading',
      prev:
        settled.state.status === 'ready'
          ? settled.state.data
          : settled.state.status === 'loading'
            ? settled.state.prev
            : null
    },
    loadMore,
    ensureLoaded
  }
}

const MAX_PAGE = 500

function settleAll(waiters: Waiter[], loaded: boolean): void {
  for (const w of waiters) w.resolve(loaded)
}

/** Updates the file-mode flags of the result for `key`; a result for another key is left alone (stale response). */
function patch(
  s: { key: string; state: TurnListState },
  key: string,
  flags: Pick<FileTurns, 'loadingMore' | 'moreFailed'>
): { key: string; state: TurnListState } {
  if (s.key !== key || s.state.status !== 'ready' || s.state.data.mode !== 'file') return s
  return { key, state: { status: 'ready', data: { ...s.state.data, ...flags } } }
}

function append(
  s: { key: string; state: TurnListState },
  key: string,
  offset: number,
  page: TurnSummary[],
  matched: number
): { key: string; state: TurnListState } {
  if (s.key !== key || s.state.status !== 'ready' || s.state.data.mode !== 'file') return s
  const d = s.state.data
  // A page that does not start where the list ends is out of date.
  if (d.turns.length !== offset) return patch(s, key, { loadingMore: false, moreFailed: false })
  return {
    key,
    state: {
      status: 'ready',
      data: { ...d, turns: [...d.turns, ...page], matched, loadingMore: false, moreFailed: false }
    }
  }
}
