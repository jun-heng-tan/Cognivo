import { useEffect, useMemo, useState } from 'react'
import type { TranscriptMissingReason, TurnContent } from '../../../../../../shared/ipc-contract'
import { ipc } from '../../../../lib/ipc'

export type SettledTurn =
  | { status: 'ready'; content: TurnContent }
  | { status: 'missing'; reason: TranscriptMissingReason }
  | { status: 'failed' }

export type TurnContentState = { status: 'loading' } | SettledTurn

const keyOf = (turnId: string | null): string => turnId ?? 'start'

/**
 * The turns of one session read so far, kept in memory only. A virtualised row that scrolls away and back reads
 * from here instead of asking main again; a new session or a refresh makes a new cache.
 */
export class TurnContentCache {
  private done = new Map<string, SettledTurn>()
  private pending = new Map<string, Promise<SettledTurn>>()

  constructor(readonly sessionId: string) {}

  peek(turnId: string | null): SettledTurn | undefined {
    return this.done.get(keyOf(turnId))
  }

  /** Reads the turn once, however many callers ask while it is on its way. */
  fetch(turnId: string | null): Promise<SettledTurn> {
    const key = keyOf(turnId)
    const hit = this.done.get(key)
    if (hit) return Promise.resolve(hit)
    let p = this.pending.get(key)
    if (!p) {
      p = ipc.transcript
        .turn({ sessionId: this.sessionId, turnId })
        .then((r): SettledTurn => {
          if (!r.ok) return { status: 'failed' }
          return r.data.status === 'ok'
            ? { status: 'ready', content: r.data.content }
            : { status: 'missing', reason: r.data.reason }
        })
        .catch((): SettledTurn => ({ status: 'failed' }))
        .then((s) => {
          this.pending.delete(key)
          this.done.set(key, s)
          return s
        })
      this.pending.set(key, p)
    }
    return p
  }
}

/** One cache per session and refresh; the old one (and any reply still on its way to it) is dropped. */
export function useTurnContentCache(sessionId: string, refreshKey: number): TurnContentCache {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => new TurnContentCache(sessionId), [sessionId, refreshKey])
}

/** A turn's content from the cache, read from main on first use. */
export function useTurnContent(cache: TurnContentCache, turnId: string | null): TurnContentState {
  const [, rerender] = useState(0)
  const hit = cache.peek(turnId)
  useEffect(() => {
    if (cache.peek(turnId)) return
    let live = true
    void cache.fetch(turnId).then(() => {
      if (live) rerender((n) => n + 1)
    })
    return () => {
      live = false
    }
  }, [cache, turnId])
  return hit ?? { status: 'loading' }
}
