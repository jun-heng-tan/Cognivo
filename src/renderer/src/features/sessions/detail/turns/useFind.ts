import { useEffect, useState } from 'react'
import type { TurnFilters } from '../../../../../../shared/ipc-contract'
import { isTurnFiltered } from '../../../../../../shared/turn-filter'
import { ipc } from '../../../../lib/ipc'

/** Milliseconds the text must rest before Find asks main. */
const DEBOUNCE_MS = 200

export interface FindMatch {
  turnId: string | null
  count: number
  /** Position among the turns that pass the filters (what `transcript:turns` pages over). */
  index: number
}

/**
 * Find in this session: the turns whose text contains `query` and pass `filters`, from main. `matches` is a new
 * array for every result, so a caller can tell a fresh result from the same one. `text` is the query once it has
 * rested, which is what the list highlights.
 */
export function useFind(
  sessionId: string,
  query: string,
  filters: TurnFilters,
  refreshKey: number,
  enabled: boolean
): { text: string; matches: FindMatch[]; settled: boolean; failed: boolean } {
  const [text, setText] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setText(query.trim()), query.trim() === '' ? 0 : DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [query])

  const key = JSON.stringify([sessionId, text, filters, refreshKey, enabled])
  const [result, setResult] = useState<{ key: string; matches: FindMatch[]; failed: boolean }>({
    key: '',
    matches: [],
    failed: false
  })
  useEffect(() => {
    if (!enabled || text === '') return
    let stale = false
    ipc.transcript
      .find({ sessionId, query: text, ...(isTurnFiltered(filters) ? { filters } : {}) })
      .then((r) => {
        if (stale) return
        setResult(
          r.ok && r.data.status === 'ok'
            ? { key, matches: r.data.matches, failed: false }
            : { key, matches: [], failed: true }
        )
      })
      .catch(() => {
        if (!stale) setResult({ key, matches: [], failed: true })
      })
    return () => {
      stale = true
    }
    // `key` stands for every input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const off = !enabled || text === ''
  return {
    text: off ? '' : text,
    matches: off || result.key !== key ? NONE : result.matches,
    settled: off || result.key === key,
    failed: !off && result.key === key && result.failed
  }
}

const NONE: FindMatch[] = []
