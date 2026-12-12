import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import { deleteUnusedNames, idForName } from '../../../../src/main/store/repositories/labels'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-labels-repo-'))
  db = openStore(join(dir, 'cognivo.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const names = (table: string): string[] =>
  (db.prepare(`SELECT name FROM ${table} ORDER BY name`).all() as { name: string }[]).map(
    (r) => r.name
  )

describe('idForName', () => {
  it('reuses a row ignoring case and inserts a new one otherwise', () => {
    const a = idForName(db, 'tags', 'Alpha')
    expect(idForName(db, 'tags', 'alpha')).toBe(a)
    const b = idForName(db, 'tags', 'Beta')
    expect(b).not.toBe(a)
    expect(names('tags')).toEqual(['Alpha', 'Beta'])
  })
})

describe('deleteUnusedNames', () => {
  it('deletes unused kept=0 names and keeps kept=1 and in-use ones', () => {
    db.prepare(`INSERT INTO sessions (session_id, source_path) VALUES ('s1', 'p')`).run()
    const used = idForName(db, 'tags', 'used')
    idForName(db, 'tags', 'unused')
    db.prepare(`INSERT INTO tags (name, kept) VALUES ('kept', 1)`).run()
    db.prepare(`INSERT INTO session_tags (session_id, tag_id) VALUES ('s1', ?)`).run(used)
    expect(deleteUnusedNames(db, 'tags')).toBe(1)
    expect(names('tags')).toEqual(['kept', 'used'])
  })
})
