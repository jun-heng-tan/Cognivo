import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDiagnosticsInfo, revealLogFolder } from '../../../../src/main/domains/diagnostics'
import { openStore } from '../../../../src/main/store/connection'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'diagnostics-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('diagnostics', () => {
  it('reports folder, version and PRAGMA user_version; null without a db', () => {
    const db = openStore(join(dir, 'd.db'))
    try {
      db.pragma('user_version = 7')
      expect(getDiagnosticsInfo({ logFolder: '/l', appVersion: '1.2.3', readDb: db })).toEqual({
        logFolder: '/l',
        appVersion: '1.2.3',
        dbSchemaVersion: 7
      })
    } finally {
      db.close()
    }
    expect(getDiagnosticsInfo({ logFolder: '/l', appVersion: '1', readDb: null })).toEqual({
      logFolder: '/l',
      appVersion: '1',
      dbSchemaVersion: null
    })
  })
  it('reveal opens the main-resolved folder and takes no renderer input', async () => {
    const open = vi.fn(async () => '')
    expect(revealLogFolder.length).toBe(2) // (logFolder, openPath): no request arg
    await revealLogFolder('/logs', open)
    expect(open).toHaveBeenCalledWith('/logs')
  })
})
