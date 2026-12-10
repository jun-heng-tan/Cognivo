import type { Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { req, root, type TestEnv } from './env'

const DAY_MS = 86_400_000

export const TABLES = ['sessions', 'api_messages', 'tool_events', 'turns'] as const
export type Counts = Record<(typeof TABLES)[number], number>

export function hashTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out[p] = createHash('sha256').update(readFileSync(p)).digest('hex')
    }
  }
  walk(dir)
  return out
}

/** Runs a script in plain-Node mode of the Electron binary (matches better-sqlite3's ABI). */
function runInElectronNode(script: string): string {
  return execFileSync(req('electron') as string, ['-e', script], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  })
}

/** Row counts, read-only. Null when the database does not exist. */
export function countRows(env: TestEnv): Counts | null {
  const dbPath = join(env.userData, 'cognivo.db')
  if (!existsSync(dbPath)) return null
  const script = `
    const D = require(${JSON.stringify(req.resolve('better-sqlite3'))});
    const db = new D(${JSON.stringify(dbPath)}, { readonly: true });
    const out = {};
    for (const t of ${JSON.stringify(TABLES)}) out[t] = db.prepare('SELECT COUNT(*) c FROM ' + t).get().c;
    console.log(JSON.stringify(out));`
  return JSON.parse(runInElectronNode(script).trim().split('\n').pop() as string) as Counts
}

/** Imported session ids, read-only. Null when the db is missing or not readable yet. */
export function sessionIds(dbPath: string): string[] | null {
  if (!existsSync(dbPath)) return null
  const script = `
    const D = require(${JSON.stringify(req.resolve('better-sqlite3'))});
    const db = new D(${JSON.stringify(dbPath)}, { readonly: true });
    console.log(JSON.stringify(db.prepare('SELECT session_id FROM sessions ORDER BY 1').all().map(r => r.session_id)));`
  try {
    return JSON.parse(runInElectronNode(script).trim().split('\n').pop() as string) as string[]
  } catch {
    return null // not created yet, or mid-migration
  }
}

/** Sessions whose labels the user saved (session_labels.updated_at set), read-only. Null when unreadable. */
export function labelledSessions(dbPath: string): number | null {
  if (!existsSync(dbPath)) return null
  const script = `
    const D = require(${JSON.stringify(req.resolve('better-sqlite3'))});
    const db = new D(${JSON.stringify(dbPath)}, { readonly: true });
    // A string: Electron colours a logged number.
    console.log(String(db.prepare('SELECT COUNT(*) c FROM session_labels WHERE updated_at IS NOT NULL').get().c));`
  try {
    return Number(runInElectronNode(script).trim().split('\n').pop())
  } catch {
    return null
  }
}

/**
 * Writes a one-session history file into `dir` from the sample fixture: the session id is replaced
 * and every record timestamp is moved to `daysAgo` days before now (so last activity is
 * controlled), and the file mtime is set to the same moment. `cwd` replaces the fixture's working
 * folder, which sets the session's project. Returns the file path.
 */
export function writeAgedSession(
  dir: string,
  sessionId: string,
  daysAgo: number,
  opts: { cwd?: string } = {}
): string {
  const fixture = readFileSync(join(root, 'tests/fixtures/sample-session-2.1.308.jsonl'), 'utf8')
  const when = new Date(Date.now() - daysAgo * DAY_MS)
  const day = when.toISOString().slice(0, 10)
  // Message, tool and turn ids are primary keys across the whole db, so make them unique per session.
  const body = fixture
    .replaceAll('sess-0001', sessionId)
    .replaceAll('2026-10-01', day)
    .replaceAll('msg_A', `msg_A_${sessionId}`)
    .replaceAll('toolu_', `toolu_${sessionId}_`)
    .replace(/"(u0b|u[0-4]|a[1-3]|s1|at1)"/g, `"$1-${sessionId}"`)
    .replaceAll('/home/test/project', opts.cwd ?? '/home/test/project')
  const file = join(dir, `${sessionId}.jsonl`)
  writeFileSync(file, body)
  utimesSync(file, when, when)
  return file
}

/** The import runner status as the renderer sees it. */
export function importStatus(
  page: Page
): Promise<{ state: string; sourcesChangedSinceSync?: boolean; lastSyncedAt: string | null }> {
  return page.evaluate(() =>
    (window as unknown as { api: { import: { status: () => Promise<never> } } }).api.import.status()
  )
}

/** Number of syncs started so far, from the app log (needs COGNIVO_LOG_TO_FILE=1). */
export function syncStartCount(env: TestEnv): number {
  const dir = join(env.userData, 'logs')
  if (!existsSync(dir)) return 0
  return readdirSync(dir)
    .filter((f) => /^app(\.\d+)?\.log$/.test(f))
    .reduce(
      (n, f) => n + (readFileSync(join(dir, f), 'utf8').match(/import\.start/g)?.length ?? 0),
      0
    )
}
