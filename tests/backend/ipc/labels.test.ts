import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  handleLabelsAdd,
  handleLabelsDelete,
  handleLabelsList,
  handleLabelsRename
} from '../../../src/main/ipc/labels'
import type { ConsentState } from '../../../src/shared/ipc-contract'
import type { SettingsStore } from '../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../src/main/store/connection'

const withStatus = (status: ConsentState['status']): SettingsStore =>
  ({ getConsentState: () => ({ status }) }) as unknown as SettingsStore
const ok = withStatus('granted')
const ADD = { kind: 'tag', name: 'auth' }
const RENAME = { kind: 'tag', from: 'auth', to: 'login' }
const DELETE = { kind: 'tag', name: 'login', sessions: 0 }

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-ipc-labels-'))
  db = openStore(join(dir, 't.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

it.each(['not_granted', 'revoked', 'outdated'] as const)(
  'refuses everything without consent (%s)',
  (status) => {
    const s = withStatus(status)
    const refused = { ok: false, error: 'no_consent' }
    expect(handleLabelsList(db, s)).toEqual(refused)
    expect(handleLabelsAdd(ADD, db, s)).toEqual(refused)
    expect(handleLabelsRename(RENAME, db, s)).toEqual(refused)
    expect(handleLabelsDelete(DELETE, db, s)).toEqual(refused)
  }
)

it('throws on invalid input', () => {
  for (const handler of [handleLabelsAdd, handleLabelsRename, handleLabelsDelete])
    for (const input of [undefined, 'x', { kind: 'nope', name: 'a' }])
      expect(() => handler(input, db, ok)).toThrow('Invalid label request')
})

it('adds, renames, lists and deletes', () => {
  expect(handleLabelsAdd(ADD, db, ok)).toEqual({ ok: true, name: 'auth' })
  expect(handleLabelsRename(RENAME, db, ok)).toEqual({ ok: true, name: 'login', sessions: 0 })
  expect(handleLabelsList(db, ok)).toMatchObject({
    ok: true,
    data: { tag: [{ name: 'login', sessions: 0 }] }
  })
  expect(handleLabelsDelete(DELETE, db, ok)).toEqual({ ok: true, sessions: 0 })
})

it('returns busy when the database stays locked', () => {
  const other = openStore(join(dir, 't.db'))
  db.pragma('busy_timeout = 0')
  other.exec('BEGIN IMMEDIATE')
  try {
    expect(handleLabelsAdd(ADD, db, ok)).toEqual({ ok: false, error: 'busy' })
  } finally {
    other.exec('ROLLBACK')
    other.close()
  }
})
