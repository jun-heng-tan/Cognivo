import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  TranscriptMissingReason,
  TurnFigureRow,
  TurnFilters
} from '../../../../../../shared/ipc-contract'
import { NO_TURN_FILTERS, isTurnFiltered } from '../../../../../../shared/turn-filter'
import { Banner } from '../../../../components/ui/Banner'
import { Chip, ChipGroup } from '../../../../components/ui/Chip'
import { VirtualList, type VirtualListHandle } from '../../../../components/ui/VirtualList'
import { Empty, plural } from '../values'
import { ExpandedTurn } from './ExpandedTurn'
import { Find } from './Find'
import { ToolPicker } from './ToolPicker'
import { TURN_PAGE, useTurnList, type TurnListData } from './useTurnList'
import { TurnRow } from './TurnRow'
import { subagentPath } from './subagent-path'
import { TurnUiContext, type TurnUi } from './turn-ui'
import { useFind } from './useFind'
import { useTurnContent, useTurnContentCache, type TurnContentCache } from './useTurnContent'

const NEEDS_TEXT = 'Needs message text, which is unavailable'

/** What the banner says about why Claude's file could not be read. */
const MISSING_NOTICE: Record<TranscriptMissingReason, string> = {
  file_missing:
    'Claude Code’s file for this session was not found at its stored location. It may have been deleted or moved, for example by Claude Code’s own cleanup.',
  outside_sources:
    'Claude Code’s file for this session is outside the folders Cognivo reads, so Cognivo does not open it.',
  unreadable: 'Claude Code’s file for this session could not be read.'
}

/** One row of the virtual list: a turn from the file, or a stored-figures row without it. */
interface Item {
  key: string
  number: number | null
  preview: string | null
  entries: number | null
  figures: TurnFigureRow | null
}

function itemsOf(d: TurnListData): Item[] {
  return d.mode === 'file'
    ? d.turns.map((t) => ({
        key: t.turnId ?? 'start',
        number: t.number,
        preview: t.preview,
        entries: t.entries,
        figures: t.figures
      }))
    : d.rows.map((r) => ({
        key: r.turnId ?? 'start',
        number: r.number,
        preview: null,
        entries: null,
        figures: r
      }))
}

/** A call to land on, from the Calls view. `nonce` makes a second click on the same call a new jump. */
export interface Jump {
  turnId: string | null
  callKey: string
  nonce: number
}

export interface TurnListProps {
  sessionId: string
  refreshKey: number
  filters: TurnFilters
  onFilters: (filters: TurnFilters) => void
  jump?: Jump | null
  onJumpDone?: () => void
}

/** How long the jumped-to call stays outlined. */
const HIT_MS = 2600
const FRAME_MS = 16
const RETRY_FRAMES = 60

/** Resolves with the first element matching `selector` under `root`, trying about once per frame; null when it never shows. */
function appears(root: () => HTMLElement | null, selector: string): Promise<Element | null> {
  return new Promise((resolve) => {
    let frames = 0
    const look = (): void => {
      const el = root()?.querySelector(selector) ?? null
      if (el || ++frames > RETRY_FRAMES) resolve(el)
      else setTimeout(look, FRAME_MS)
    }
    look()
  })
}

/** A value inside a quoted attribute selector. */
const attr = (v: string): string => v.replace(/["\\]/g, '\\$&')

const reducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** An open turn read from Claude's file. */
function OpenTurn({
  cache,
  turnId,
  scope
}: {
  cache: TurnContentCache
  turnId: string | null
  scope: string
}): React.JSX.Element {
  return <ExpandedTurn scope={scope} content={useTurnContent(cache, turnId)} />
}

/** The Turns view (spec §7.2): one row per turn with its text preview and stored figures, filtered in main. */
export function TurnList({
  sessionId,
  refreshKey,
  filters,
  onFilters,
  jump = null,
  onJumpDone
}: TurnListProps): React.JSX.Element {
  const { state, loadMore, ensureLoaded } = useTurnList(sessionId, filters, refreshKey)
  const cache = useTurnContentCache(sessionId, refreshKey)
  const list = useRef<VirtualListHandle>(null)
  const body = useRef<HTMLDivElement>(null)
  // The open rows belong to one session; another session starts with none open.
  const [expanded, setExpanded] = useState<{ sessionId: string; keys: ReadonlySet<string> }>({
    sessionId,
    keys: new Set()
  })
  const open = useMemo(
    () => (expanded.sessionId === sessionId ? expanded.keys : new Set<string>()),
    [expanded, sessionId]
  )
  /** Changes the open set from the latest one, so an async step never works from an old copy. */
  const update = useCallback(
    (change: (keys: Set<string>) => void): void =>
      setExpanded((prev) => {
        const keys = new Set(prev.sessionId === sessionId ? prev.keys : [])
        change(keys)
        return { sessionId, keys }
      }),
    [sessionId]
  )
  const toggle = useCallback(
    (key: string): void => update((keys) => void (keys.delete(key) || keys.add(key))),
    [update]
  )

  const [query, setQuery] = useState('')
  // The jumped-to call, outlined for HIT_MS. `nonce` restarts the timer when the same call is opened again.
  const [hit, setHit] = useState<{ callKey: string; nonce: number } | null>(null)
  useEffect(() => {
    if (!hit) return
    const t = setTimeout(() => setHit(null), HIT_MS)
    return () => clearTimeout(t)
  }, [hit])

  const data =
    state.status === 'ready' ? state.data : state.status === 'loading' ? state.prev : null
  const missing = data?.mode === 'missing'
  // Without the file nothing says which turns are slash commands, so a kept Slash filter is ignored for this
  // session (useTurnList does the same) and stays stored for the next one.
  const shown = missing ? { ...filters, slash: false } : filters

  const find = useFind(sessionId, query, filters, refreshKey, !missing)
  // The step belongs to one result: a new result starts at its first match.
  const [step, setStep] = useState<{ of: unknown; at: number }>({ of: null, at: 0 })
  const cur = step.of === find.matches ? step.at : 0
  const here = find.matches[cur]
  const stepBy = (by: 1 | -1): void => {
    const n = find.matches.length
    if (n > 0) setStep({ of: find.matches, at: (cur + by + n) % n })
  }

  // Land on the current match: page it in, open it and bring the first highlight into view.
  useEffect(() => {
    if (!here) return
    const stop = new AbortController()
    const live = (): boolean => !stop.signal.aborted
    const key = here.turnId ?? 'start'
    void (async () => {
      if (!(await ensureLoaded({ turnId: here.turnId, index: here.index }, stop.signal))) return
      if (!live()) return
      update((keys) => void keys.add(key))
      list.current?.scrollToKey(key)
      // Find runs only with the file, so the turn's content is on its way; wait for it before looking.
      await cache.fetch(here.turnId)
      if (!live()) return
      const mark = await appears(() => body.current, `[data-key="${attr(key)}"] mark`)
      if (live()) mark?.scrollIntoView?.({ block: 'center' })
    })()
    return () => stop.abort()
  }, [here, ensureLoaded, update, cache])

  // Land on a call from the Calls view: open its turn (and the subagent runs around it) and outline it.
  const done = useRef(onJumpDone)
  const mode = useRef(data?.mode)
  useEffect(() => {
    done.current = onJumpDone
    mode.current = data?.mode
  })
  useEffect(() => {
    if (!jump) return
    const stop = new AbortController()
    const live = (): boolean => !stop.signal.aborted
    const key = jump.turnId ?? 'start'
    void (async () => {
      setQuery('')
      if (await ensureLoaded({ turnId: jump.turnId }, stop.signal)) {
        if (!live()) return
        update((keys) => void keys.add(key))
        list.current?.scrollToKey(key)
        // Without the file the stored row is all there is: no call to outline.
        const turn = mode.current === 'missing' ? null : await cache.fetch(jump.turnId)
        if (live() && turn?.status === 'ready') {
          const path = subagentPath(turn.content.entries, jump.callKey)
          update((keys) => {
            let scope = key
            for (const callKey of path) {
              keys.add(`${scope}:${callKey}:sub`)
              scope = `${scope}:${callKey}`
            }
          })
          const el = await appears(() => body.current, `[data-call="${attr(jump.callKey)}"]`)
          if (live() && el) {
            el.scrollIntoView?.({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
            setHit({ callKey: jump.callKey, nonce: jump.nonce })
          }
        }
      }
      if (live()) done.current?.()
    })()
    return () => stop.abort()
  }, [jump, ensureLoaded, cache, update])

  const ui = useMemo<TurnUi>(
    () => ({ query: find.text, hit: hit?.callKey ?? null, open, toggle }),
    [find.text, hit, open, toggle]
  )

  if (state.status === 'failed')
    return (
      <Banner tone="error">The turns could not be loaded. Choose another tab and come back.</Banner>
    )

  const set = (patch: Partial<TurnFilters>): void => onFilters({ ...filters, ...patch })
  const filtered = isTurnFiltered(shown)
  const items = data ? itemsOf(data) : []
  const n = find.matches.length
  const findStatus =
    find.text === '' || !find.settled
      ? ''
      : find.failed
        ? 'Find could not search this session. Choose another tab and come back.'
        : n === 0
          ? 'No matches'
          : `${cur + 1} of ${plural(n, 'turn', 'turns')}`

  return (
    <div ref={body} className="flex flex-col gap-3">
      {data?.mode === 'missing' ? (
        <Banner tone="caution">
          <b>Message text is unavailable.</b> {MISSING_NOTICE[data.reason]} Turn rows are built from
          figures Cognivo stored, and the labels above are unaffected.
        </Banner>
      ) : null}

      <Find
        query={query}
        onQuery={setQuery}
        status={findStatus}
        matches={n}
        onStep={stepBy}
        disabled={missing}
      />

      <ChipGroup label="Turn filters">
        <Chip selected={!filtered} onClick={() => onFilters(NO_TURN_FILTERS)}>
          All
        </Chip>
        <Chip selected={filters.prompts} onClick={() => set({ prompts: !filters.prompts })}>
          Prompts
        </Chip>
        <Chip
          selected={shown.slash}
          disabled={missing}
          title={missing ? NEEDS_TEXT : undefined}
          onClick={() => set({ slash: !filters.slash })}
        >
          Slash commands
        </Chip>
        <ToolPicker
          label="Tool calls"
          heading="Turns that called any of:"
          tools={data?.toolCounts ?? []}
          picked={filters.tools}
          selected={filters.toolCalls || filters.tools.length > 0}
          onChange={(tools) => set({ tools })}
          extra={
            <label className="flex cursor-pointer items-center gap-2 rounded-small px-2 py-1 text-sm hover:bg-accent-soft">
              <input
                type="checkbox"
                checked={filters.toolCalls}
                onChange={() => set({ toolCalls: !filters.toolCalls })}
              />
              Any tool call
            </label>
          }
        />
        <Chip selected={filters.errors} onClick={() => set({ errors: !filters.errors })}>
          Errors
        </Chip>
        <Chip selected={filters.subagents} onClick={() => set({ subagents: !filters.subagents })}>
          Subagents
        </Chip>
        <Chip
          selected={filters.compaction}
          onClick={() => set({ compaction: !filters.compaction })}
        >
          Compaction
        </Chip>
      </ChipGroup>

      <p
        className="m-0 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-muted"
        aria-live="polite"
        aria-busy={state.status === 'loading'}
      >
        {data ? (
          <>
            <span>
              {filtered
                ? `Showing ${data.matched} of ${plural(data.total, 'turn', 'turns')}`
                : plural(data.total, 'turn', 'turns')}
            </span>
            {data.mode === 'file' && data.matched > TURN_PAGE ? (
              <span>
                Loaded {data.turns.length} of {data.matched}
              </span>
            ) : null}
            {data.mode === 'file' && data.loadingMore ? <span>Loading more turns…</span> : null}
            {data.mode === 'file' && data.moreFailed ? (
              <span>More turns could not be loaded.</span>
            ) : null}
          </>
        ) : (
          <span>Loading the turns</span>
        )}
      </p>

      {data && items.length === 0 ? (
        <div className="rounded-panel border border-rule bg-page">
          <Empty>
            <span className="block px-5 py-10 text-center">
              {filtered
                ? 'No turns match these filters.'
                : 'No typed prompts or responses were recorded for this session.'}
            </span>
          </Empty>
        </div>
      ) : data ? (
        <TurnUiContext.Provider value={ui}>
          <VirtualList
            ref={list}
            label="Turns"
            className="h-[min(680px,calc(100vh-300px))] min-h-80 rounded-panel border border-rule bg-page px-2.5"
            items={items}
            itemKey={(i) => i.key}
            estimateHeight={72}
            onNearEnd={data.mode === 'file' ? loadMore : undefined}
            footer={
              data.mode === 'file' && data.turns.length < data.matched ? (
                <div className="py-2 text-center text-sm">
                  <button
                    type="button"
                    disabled={data.loadingMore}
                    onClick={() => loadMore()}
                    className="cursor-pointer p-0 text-accent-strong underline disabled:cursor-default disabled:text-ink-muted"
                  >
                    Load more
                  </button>
                </div>
              ) : null
            }
            renderItem={(i) => (
              <div className="py-1">
                <TurnRow
                  number={i.number}
                  preview={i.preview}
                  entries={i.entries}
                  figures={i.figures}
                  missing={data.mode === 'missing' ? data.reason : null}
                  expanded={open.has(i.key)}
                  onToggle={() => toggle(i.key)}
                  query={find.text}
                  current={here !== undefined && (here.turnId ?? 'start') === i.key}
                >
                  {data.mode === 'file' ? (
                    <OpenTurn
                      cache={cache}
                      turnId={i.key === 'start' ? null : i.key}
                      scope={i.key}
                    />
                  ) : undefined}
                </TurnRow>
              </div>
            )}
          />
        </TurnUiContext.Provider>
      ) : null}

      <p className="m-0 text-sm text-ink-muted">
        Filters combine (a turn must match all of them) and are kept when you open another session.
        Message text is read from Claude’s file when you open this tab and held in memory only.
      </p>
    </div>
  )
}
