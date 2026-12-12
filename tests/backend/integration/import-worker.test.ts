// Real worker thread (built bundle) against a temp DB and synthetic fixtures.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createImportRunner,
  createNodeWorkerFactory,
  type ImportRunnerDeps
} from '../../../src/main/worker/runner'
import { createSettingsStore } from '../../../src/main/domains/settings/settings-store'
import { loadBundledPriceList } from '../../../src/main/domains/pricing'
import { effectivePricing } from '../../../src/shared/pricing'
import { openStore } from '../../../src/main/store/connection'
import { buildImportWorker } from '../../helpers/build-worker'
import { writeSyntheticHistory } from '../../helpers/synthetic-history'

let built: { path: string; dir: string }
let dir: string
beforeAll(async () => {
  built = await buildImportWorker()
  dir = mkdtempSync(join(tmpdir(), 'worker-it-'))
}, 60_000)
afterAll(() => {
  rmSync(built.dir, { recursive: true, force: true })
  rmSync(dir, { recursive: true, force: true })
})

function runner(name: string, root: string, getPricing?: ImportRunnerDeps['getPricing']) {
  const sub = join(dir, name)
  mkdirSync(sub, { recursive: true })
  const settings = createSettingsStore(join(sub, 'settings.json'))
  settings.grantConsent()
  const dbPath = join(sub, 'app.db')
  openStore(dbPath).close() // main applies migrations first
  const r = createImportRunner({
    dbPath,
    settings,
    getSources: () => [root],
    getPricing,
    createWorker: createNodeWorkerFactory(built.path)
  })
  const count = (t: string): number => {
    const db = openStore(dbPath)
    try {
      return (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
    } finally {
      db.close()
    }
  }
  return { r, dbPath, count }
}

describe('import worker (real thread)', () => {
  it('imports the sample fixture on its own connection', async () => {
    const root = join(dir, 'fx', 'projects')
    mkdirSync(join(root, '-p'), { recursive: true })
    copyFileSync(
      join(__dirname, '..', '..', 'fixtures', 'sample-session-2.1.308.jsonl'),
      join(root, '-p', 'sess-0001.jsonl')
    )
    const { r, count } = runner('basic', root)
    expect(r.start()).toEqual({ started: true })
    await r.whenIdle()
    expect(r.status()).toMatchObject({ state: 'done', error: null })
    expect(count('sessions')).toBeGreaterThan(0)
    expect(count('api_messages')).toBeGreaterThan(0)
    // The worker derives session_metrics after the import.
    expect(count('session_metrics')).toBe(count('sessions'))
  }, 30_000)

  it('cancel mid-way leaves a consistent DB and a second run completes', async () => {
    const root = join(dir, 'big', 'projects')
    writeSyntheticHistory(root, 1, 12 * 1024 * 1024)
    const { r, count } = runner('cancel', root)
    r.start()
    // Cancel as soon as the worker reports progress.
    await new Promise<void>((resolve) => {
      const t = setInterval(() => {
        if (r.status().state !== 'running' || (r.status().progress?.bytesDone ?? 0) > 0) {
          r.cancel()
          clearInterval(t)
          resolve()
        }
      }, 5)
    })
    await r.whenIdle()
    expect(r.status().state).toBe('cancelled')
    const partial = count('tool_events')
    expect(partial).toBeGreaterThan(0)

    const db = openStore(join(dir, 'cancel', 'app.db'))
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
    db.close()

    r.start()
    await r.whenIdle()
    expect(r.status().state).toBe('done')
    const total = count('tool_events')
    expect(total).toBeGreaterThan(partial)

    // A third run changes nothing (idempotent).
    r.start()
    await r.whenIdle()
    expect(count('tool_events')).toBe(total)
  }, 60_000)

  it('a reprice job reports progress and done, and prices stored messages', async () => {
    const root = join(dir, 'rp', 'projects')
    mkdirSync(join(root, '-p'), { recursive: true })
    copyFileSync(
      join(__dirname, '..', '..', 'fixtures', 'sample-session-2.1.308.jsonl'),
      join(root, '-p', 'sess-0001.jsonl')
    )
    const l = loadBundledPriceList()
    if (!l.ok) throw new Error(l.error)
    const pricing = effectivePricing(l.list, {})
    const { r, dbPath, count } = runner('reprice', root, () => ({ pricing, hash: 'h' }))
    r.start()
    await r.whenIdle()
    expect(count('api_messages')).toBeGreaterThan(0)
    const db0 = openStore(dbPath)
    db0.prepare('UPDATE api_messages SET cost_status = NULL, derived_cost_micro_usd = NULL').run()
    db0.close()
    expect(r.startRecalculate()).toEqual({ ok: true })
    await r.whenIdle()
    expect(r.status()).toMatchObject({ state: 'done', job: 'recalculate', error: null })
    expect(r.status().recalc?.sessionsDone).toBe(r.status().recalc?.sessionsTotal)
    expect(r.status().recalc?.sessionsTotal).toBeGreaterThan(0)
    const db = openStore(dbPath)
    const n = (
      db.prepare('SELECT COUNT(*) n FROM api_messages WHERE cost_status IS NULL').get() as {
        n: number
      }
    ).n
    db.close()
    expect(n).toBe(0)
  }, 30_000)
})
