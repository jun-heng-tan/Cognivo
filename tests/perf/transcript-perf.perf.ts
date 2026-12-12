// Perf sanity for the transcript reader: 600 turns of 3 tool calls with ~1 KB output each.
// Budgets: cold build under 1.5 s, a warm turns page under 50 ms, a find under 200 ms.
// If the cold build fails, move `build` to a worker (plan risk table) rather than relaxing the budget.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { importHistory } from '../../src/main/domains/importer'
import {
  handleTranscriptFind,
  handleTranscriptTurn,
  handleTranscriptTurns
} from '../../src/main/ipc/transcript'
import { openStore } from '../../src/main/store/connection'
import { clearTranscripts } from '../../src/main/domains/transcript/cache'
import type { SettingsStore } from '../../src/main/domains/settings/settings-store'
import { writeSyntheticTranscript } from '../helpers/synthetic-history'

const settings = {
  getConsentState: () => ({ status: 'granted', grantedAt: null, policyVersion: 1 })
} as unknown as SettingsStore
const quiet = { error: () => {}, warn: () => {}, info: () => {}, debug: () => {} }

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t = performance.now()
  const r = await fn()
  return [r, performance.now() - t]
}

it('builds 600 turns, pages and finds within budget', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cognivo-tperf-'))
  try {
    const root = join(dir, 'projects')
    const proj = join(root, 'p')
    mkdirSync(proj, { recursive: true })
    const bytes = writeSyntheticTranscript(join(proj, 's1.jsonl'), 's1', 600)
    const db = openStore(join(dir, 'perf.db'))
    importHistory(db, { sources: [root], retentionDays: null })
    const d = { db, settings, sourceRoots: () => [root], log: quiet }
    clearTranscripts()

    const [first, cold] = await timed(() =>
      handleTranscriptTurns({ sessionId: 's1', offset: 0, limit: 100 }, d)
    )
    const [page, warm] = await timed(() =>
      handleTranscriptTurns({ sessionId: 's1', offset: 100, limit: 100 }, d)
    )
    const [one, turn] = await timed(() =>
      handleTranscriptTurn({ sessionId: 's1', turnId: 's1_p300' }, d)
    )
    const [found, find] = await timed(() =>
      handleTranscriptFind({ sessionId: 's1', query: 'findme3' }, d)
    )
    console.log(
      `PERF transcript ${(bytes / 1048576).toFixed(1)} MB: cold build+page ${cold.toFixed(0)} ms, warm page ${warm.toFixed(1)} ms, turn ${turn.toFixed(1)} ms, find ${find.toFixed(1)} ms`
    )
    expect(first.ok && first.data.status === 'ok' && first.data.total).toBe(600)
    expect(page.ok && page.data.status === 'ok' && page.data.turns).toHaveLength(100)
    expect(one.ok).toBe(true)
    expect(found.ok && found.data.status === 'ok' && found.data.matches).toHaveLength(60)
    expect(cold).toBeLessThan(1500)
    expect(warm).toBeLessThan(50)
    expect(find).toBeLessThan(200)
    db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
