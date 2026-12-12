import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getSubagentDescriptions } from '../../../../src/main/domains/sessions/operations'
import type { ConsentState } from '../../../../src/shared/ipc-contract'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../../src/main/store/connection'

const settings = (status: ConsentState['status']) =>
  ({
    getConsentState: () => ({ status, grantedAt: null, policyVersion: 1 })
  }) as unknown as SettingsStore

let dir: string
let root: string
let sub: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-desc-'))
  root = join(dir, 'projects')
  sub = join(root, 'p', 's1', 'subagents')
  mkdirSync(sub, { recursive: true })
  db = openStore(join(dir, 't.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function source(agentId: string, folder = sub): string {
  db.prepare(
    `INSERT INTO source_files (path, kind, session_id, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
     VALUES (?, 'subagent', 's1', 0, 0, 0, 'ok', 0, 'x')`
  ).run(join(folder, `agent-${agentId}.jsonl`))
  return join(folder, `agent-${agentId}.meta.json`)
}
const read = async (id: unknown = 's1', roots = [root]) =>
  getSubagentDescriptions(id, db, settings('granted'), () => roots)

describe('subagent descriptions', () => {
  it('reads descriptions for the session, null when missing, broken or empty', async () => {
    writeFileSync(source('a'), '{"description":"Find callers"}')
    source('b')
    writeFileSync(source('c'), '{bad')
    writeFileSync(source('d'), '{"description":" "}')
    expect(await read()).toEqual({
      ok: true,
      data: { a: 'Find callers', b: null, c: null, d: null }
    })
    expect(await read('other')).toEqual({ ok: true, data: {} })
  })

  it('stores nothing', async () => {
    writeFileSync(source('a'), '{"description":"SECRET_DESCRIPTION"}')
    await read()
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string
    }[]
    for (const t of tables)
      expect(JSON.stringify(db.prepare(`SELECT * FROM ${t.name}`).all())).not.toContain('SECRET_')
  })

  it('refuses without consent and throws on an invalid id', async () => {
    expect(await getSubagentDescriptions('s1', db, settings('revoked'), () => [root])).toEqual({
      ok: false,
      error: 'no_consent'
    })
    await expect(read(42)).rejects.toThrow('Invalid session id')
    await expect(read('x'.repeat(201))).rejects.toThrow('Invalid session id')
  })

  it('reads nothing outside the configured sources, symlinks included', async () => {
    const outside = join(dir, 'outside')
    mkdirSync(outside)
    writeFileSync(source('a', outside), '{"description":"no"}')
    writeFileSync(join(outside, 'secret.json'), '{"description":"no"}')
    symlinkSync(join(outside, 'secret.json'), source('b'))
    writeFileSync(source('c'), '{"description":"yes"}')
    expect(await read()).toEqual({ ok: true, data: { a: null, b: null, c: 'yes' } })
    expect(await read('s1', [])).toEqual({ ok: true, data: { a: null, b: null, c: null } })
  })

  it('ignores folders, pipes and oversized files, and cuts a long description', async () => {
    mkdirSync(source('a'))
    if (process.platform !== 'win32') execFileSync('mkfifo', [source('b')])
    writeFileSync(source('c'), JSON.stringify({ description: 'x'.repeat(300 * 1024) }))
    writeFileSync(source('d'), JSON.stringify({ description: 'y'.repeat(1000) }))
    const r = await read()
    expect(r.ok && [r.data.a, r.data.b ?? null, r.data.c]).toEqual([null, null, null])
    expect(r.ok && r.data.d).toBe('y'.repeat(300))
  })
})
