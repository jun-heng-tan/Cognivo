import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../src/main/store/connection'
import { inTransaction, transactional } from '../../../src/main/store/transaction'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-tx-'))
  db = openStore(join(dir, 'cognivo.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const add = (id: string) =>
  db.prepare(`INSERT INTO sessions (session_id, source_path) VALUES (?, 'p')`).run(id)
const ids = () =>
  (
    db.prepare('SELECT session_id AS id FROM sessions ORDER BY session_id').all() as {
      id: string
    }[]
  ).map((r) => r.id)

describe('inTransaction', () => {
  it('commits and returns the callback result', () => {
    const r = inTransaction(db, () => {
      add('a')
      return 7
    })
    expect(r).toBe(7)
    expect(ids()).toEqual(['a'])
  })

  it('rolls back everything when the callback throws', () => {
    expect(() =>
      inTransaction(db, () => {
        add('a')
        throw new Error('boom')
      })
    ).toThrow('boom')
    expect(ids()).toEqual([])
  })

  it('nests as a savepoint: a caught inner throw undoes only the inner part', () => {
    inTransaction(db, () => {
      add('outer')
      try {
        inTransaction(db, () => {
          add('inner')
          throw new Error('inner')
        })
      } catch {
        // swallowed: the outer transaction carries on
      }
    })
    expect(ids()).toEqual(['outer'])
  })
})

describe('transactional', () => {
  it('builds once and runs many times, each call atomic', () => {
    const put = transactional(db, (id: string, fail: boolean) => {
      add(id)
      if (fail) throw new Error('fail')
      return id
    })
    expect(put('a', false)).toBe('a')
    expect(() => put('b', true)).toThrow('fail')
    expect(put('c', false)).toBe('c')
    expect(ids()).toEqual(['a', 'c'])
  })
})
