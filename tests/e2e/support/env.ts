import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  cpSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { join } from 'node:path'

/** Shared plumbing for the Electron e2e specs. Everything runs against throwaway temp dirs. */
export const root = join(__dirname, '../../..')
export const req = createRequire(join(root, 'package.json'))

export const SESSION_ID = 'sess-0001'

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export interface TestEnv {
  /** The throwaway root; removed by removeEnv. */
  base: string
  /** COGNIVO_USER_DATA_DIR */
  userData: string
  /** COGNIVO_HISTORY_DIR (a "projects" folder) */
  history: string
  /** One project folder inside history. */
  project: string
}

/** Creates the temp dirs. With `fixtures` (default) the project holds the sample session and subagent. */
export function createEnv(prefix = 'cognivo-e2e-', opts: { fixtures?: boolean } = {}): TestEnv {
  const base = mkdtempSync(join(tmpdir(), prefix))
  const userData = join(base, 'userdata')
  const history = join(base, 'projects')
  const project = join(history, '-home-test-project')
  mkdirSync(userData)
  mkdirSync(project, { recursive: true })
  if (opts.fixtures ?? true) {
    mkdirSync(join(project, SESSION_ID, 'subagents'), { recursive: true })
    const fx = join(root, 'tests/fixtures')
    cpSync(join(fx, 'sample-session-2.1.308.jsonl'), join(project, `${SESSION_ID}.jsonl`))
    cpSync(
      join(fx, 'sample-subagent-2.1.308.jsonl'),
      join(project, SESSION_ID, 'subagents', 'agent-xyz.jsonl')
    )
  }
  return { base, userData, history, project }
}

export function removeEnv(env: TestEnv | undefined): void {
  if (env) rmSync(env.base, { recursive: true, force: true })
}

export interface SettingsSeed {
  consent?: { status?: string; grantedAt?: string | null; policyVersion?: number }
  sources?: Array<{ id: string; path: string; lastSyncedAt: string | null }>
  sourcesChangedSinceSync?: boolean
  retention?: { days: number | null }
  lastSyncedAt?: string
}

/** Writes settings.json in the current shape. Defaults: consent granted, no sources, keep forever. */
export function seedSettings(userData: string, partial: SettingsSeed = {}): string {
  const settings = {
    schemaVersion: 1,
    consent: {
      status: 'granted',
      grantedAt: new Date().toISOString(),
      policyVersion: 1,
      ...partial.consent
    },
    sources: partial.sources ?? [],
    sourcesChangedSinceSync: partial.sourcesChangedSinceSync ?? false,
    retention: partial.retention ?? { days: null },
    ...(partial.lastSyncedAt ? { lastSyncedAt: partial.lastSyncedAt } : {})
  }
  const p = join(userData, 'settings.json')
  writeFileSync(p, JSON.stringify(settings))
  return p
}

export function readSettings(userData: string): Record<string, unknown> | null {
  const p = join(userData, 'settings.json')
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>) : null
}

export function consentStatus(userData: string): string | null {
  const consent = readSettings(userData)?.['consent'] as { status?: string } | undefined
  return consent?.status ?? null
}

export function appEnv(env: TestEnv, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...(process.env as Record<string, string>),
    COGNIVO_USER_DATA_DIR: env.userData,
    COGNIVO_HISTORY_DIR: env.history,
    ...extra
  }
}

export async function waitFor<T>(fn: () => T | null | false, ms: number): Promise<T | null> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = fn()
    if (v) return v
    await sleep(500)
  }
  return null
}
