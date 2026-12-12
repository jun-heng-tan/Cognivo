import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore } from '../../../src/main/store/connection'
import { deleteDatabaseFiles } from '../../../src/main/store/reset'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-reset-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('deleteDatabaseFiles', () => {
  it('removes the db, wal and shm files', () => {
    const p = join(dir, 'cognivo.db')
    for (const f of [p, p + '-wal', p + '-shm']) writeFileSync(f, 'x')
    deleteDatabaseFiles(p)
    for (const f of [p, p + '-wal', p + '-shm']) expect(existsSync(f)).toBe(false)
  })

  it('leaves sibling files and directories untouched', () => {
    const p = join(dir, 'cognivo.db')
    writeFileSync(p, 'x')
    writeFileSync(join(dir, 'settings.json'), '{}')
    writeFileSync(join(dir, 'cognivo.db.bak'), 'bak')
    mkdirSync(join(dir, 'logs'))
    writeFileSync(join(dir, 'logs', 'x.log'), 'log')
    deleteDatabaseFiles(p)
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).toBe('{}')
    expect(readFileSync(join(dir, 'cognivo.db.bak'), 'utf8')).toBe('bak')
    expect(readFileSync(join(dir, 'logs', 'x.log'), 'utf8')).toBe('log')
  })

  it('does not throw when files are missing', () => {
    const p = join(dir, 'missing.db')
    expect(() => deleteDatabaseFiles(p)).not.toThrow()
    writeFileSync(p, 'x')
    expect(() => deleteDatabaseFiles(p)).not.toThrow()
  })

  it('works after a real store with WAL activity is closed', () => {
    const p = join(dir, 'cognivo.db')
    const db = openStore(p)
    db.exec('CREATE TABLE IF NOT EXISTS reset_probe(x); INSERT INTO reset_probe VALUES (1);')
    expect(existsSync(p + '-wal')).toBe(true)
    db.close()
    deleteDatabaseFiles(p)
    for (const f of [p, p + '-wal', p + '-shm']) expect(existsSync(f)).toBe(false)
  })
})
