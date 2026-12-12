import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import { subagentSourcePaths } from '../../../../src/main/store/repositories/source-files'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-source-files-repo-'))
  db = openStore(join(dir, 'cognivo.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('subagentSourcePaths', () => {
  it('returns only the subagent files of the given session', () => {
    for (const id of ['s1', 's2'])
      db.prepare(`INSERT INTO sessions (session_id, source_path) VALUES (?, 'p')`).run(id)
    const add = db.prepare(
      `INSERT INTO source_files (path, kind, session_id, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
       VALUES (?, ?, ?, 1, 1, 1, 'ok', 0, '2026-01-01T00:00:00.000Z')`
    )
    add.run('/a/agent-1.jsonl', 'subagent', 's1')
    add.run('/a/agent-2.jsonl', 'subagent', 's1')
    add.run('/a/main.jsonl', 'session', 's1')
    add.run('/b/agent-3.jsonl', 'subagent', 's2')
    expect(subagentSourcePaths(db, 's1').sort()).toEqual(['/a/agent-1.jsonl', '/a/agent-2.jsonl'])
    expect(subagentSourcePaths(db, 'none')).toEqual([])
  })
})
