// The import runs in a worker, so the main event loop must stay responsive while ~30 MB is imported.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createImportRunner, createNodeWorkerFactory } from '../../../src/main/worker/runner'
import { createSettingsStore } from '../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../src/main/store/connection'
import { buildImportWorker } from '../../helpers/build-worker'
import { writeSyntheticHistory } from '../../helpers/synthetic-history'

let built: { path: string; dir: string }
let dir: string
beforeAll(async () => {
  built = await buildImportWorker()
  dir = mkdtempSync(join(tmpdir(), 'lag-'))
}, 60_000)
afterAll(() => {
  rmSync(built.dir, { recursive: true, force: true })
  rmSync(dir, { recursive: true, force: true })
})

it('keeps main event-loop lag under 200 ms while importing ~30 MB', async () => {
  const root = join(dir, 'projects')
  mkdirSync(root, { recursive: true })
  const bytes = writeSyntheticHistory(root, 3, 10 * 1024 * 1024)
  expect(bytes).toBeGreaterThan(28 * 1024 * 1024)

  const dbPath = join(dir, 'app.db')
  openStore(dbPath).close()
  const settings = createSettingsStore(join(dir, 'settings.json'))
  settings.grantConsent()
  const r = createImportRunner({
    dbPath,
    settings,
    getSources: () => [root],
    createWorker: createNodeWorkerFactory(built.path)
  })

  const INTERVAL = 10
  let last = performance.now()
  let maxLag = 0
  const timer = setInterval(() => {
    const now = performance.now()
    maxLag = Math.max(maxLag, now - last - INTERVAL)
    last = now
  }, INTERVAL)
  const t0 = performance.now()
  r.start()
  await r.whenIdle()
  clearInterval(timer)
  console.log(
    `LAG max event-loop lag ${maxLag.toFixed(1)} ms during ${((performance.now() - t0) / 1000).toFixed(1)} s import of ${(bytes / 1048576).toFixed(1)} MB`
  )
  expect(r.status().state).toBe('done')
  expect(maxLag).toBeLessThan(200)
}, 90_000)
