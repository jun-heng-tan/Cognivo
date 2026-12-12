// A temp source folder holding the transcript fixtures, imported into a temp database.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { importHistory } from '../../../../src/main/domains/importer'
import type { ScopedLogger } from '../../../../src/main/logging/logger'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../../src/main/store/connection'
import type { ConsentState } from '../../../../src/shared/ipc-contract'

export const SESSION = 'sess-tr'
const FIX = join(__dirname, '..', '..', '..', 'fixtures')

export interface TranscriptEnv {
  dir: string
  root: string
  mainFile: string
  subFile: string
  db: Database.Database
  /** Everything logged, as one string, to check that no text reaches a log. */
  logged: string[]
  log: ScopedLogger
  cleanup: () => void
}

export const settings = (status: ConsentState['status'] = 'granted'): SettingsStore =>
  ({
    getConsentState: () => ({ status, grantedAt: null, policyVersion: 1 })
  }) as unknown as SettingsStore

/** Copies the fixtures under a project folder, links the subagent to its Agent call, and imports. */
export function createTranscriptEnv(opts: { importNow?: boolean } = {}): TranscriptEnv {
  const dir = mkdtempSync(join(tmpdir(), 'cognivo-tr-'))
  const root = join(dir, 'projects')
  const proj = join(root, '-home-test-project')
  const subs = join(proj, SESSION, 'subagents')
  mkdirSync(subs, { recursive: true })
  const mainFile = join(proj, `${SESSION}.jsonl`)
  const subFile = join(subs, 'agent-ag1.jsonl')
  copyFileSync(join(FIX, 'transcript-2.1.308.jsonl'), mainFile)
  copyFileSync(join(FIX, 'transcript-subagent-2.1.308.jsonl'), subFile)
  writeFileSync(
    join(subs, 'agent-ag1.meta.json'),
    JSON.stringify({
      agentType: 'Explore',
      toolUseId: 'toolu_agent',
      description: 'SECRET_AGENT_META_DESC'
    })
  )
  const db = openStore(join(dir, 'test.db'))
  if (opts.importNow !== false) importHistory(db, { sources: [root], retentionDays: null })
  const logged: string[] = []
  const sink =
    () =>
    (...args: unknown[]): void => {
      logged.push(JSON.stringify(args))
    }
  const log: ScopedLogger = { error: sink(), warn: sink(), info: sink(), debug: sink() }
  return {
    dir,
    root,
    mainFile,
    subFile,
    db,
    logged,
    log,
    cleanup: () => {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }
}
