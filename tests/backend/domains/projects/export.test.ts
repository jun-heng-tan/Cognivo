import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detailCsv, listCsv } from '../../../../src/main/domains/projects/csv'
import { projectDetail } from '../../../../src/main/domains/projects/detail'
import {
  exportFileName,
  exportProjects,
  parseProjectExportRequest,
  safeFilePart,
  type ProjectExportDeps
} from '../../../../src/main/domains/projects/export'
import { listProjects } from '../../../../src/main/domains/projects/list'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../../src/main/store/connection'
import type { ConsentState, ProjectExportRequest } from '../../../../src/shared/ipc-contract'
import { derive, response, session } from './detail-fixture'

const LA = 'America/Los_Angeles'
const NOW = new Date('2026-10-31T20:00:00.000Z') // Oct 31, 13:00 PDT
const OPTS = { now: () => NOW, timeZone: LA }

const withStatus = (status: ConsentState['status']) =>
  ({
    getConsentState: () => ({ status, grantedAt: null, policyVersion: 1 })
  }) as unknown as SettingsStore
const GRANTED = withStatus('granted')

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-project-export-'))
  db = openStore(join(dir, 't.db'))
  session(db, 'a', { project: 'Alpha', title: 'First', startedAt: '2026-10-30T17:00:00.000Z' })
  session(db, 'b', { project: 'Beta' })
  response(db, 'a', '2026-10-30T17:00:00.000Z', { cost: 1_500_000 })
  response(db, 'b', '2026-10-30T18:00:00.000Z', { cost: 200 })
  derive(db)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function fakeDeps(path: string | null): ProjectExportDeps & {
  showSaveDialog: ReturnType<typeof vi.fn>
  writeFile: ReturnType<typeof vi.fn>
} {
  return {
    showSaveDialog: vi.fn(async () => path),
    writeFile: vi.fn(async (p: string, d: string) => writeFileSync(p, d, 'utf8'))
  }
}

const LIST = { kind: 'list', selection: { range: '7d' }, search: '' }
const DETAIL = { kind: 'detail', selection: { range: '7d' }, project: 'alpha' }

describe('exportProjects', () => {
  it('writes the list CSV to the chosen path and reports it', async () => {
    const out = join(dir, 'list.csv')
    const deps = fakeDeps(out)
    const r = await exportProjects({ ...LIST, search: 'alp' }, db, GRANTED, deps, OPTS)
    expect(r).toEqual({ ok: true, status: 'saved', path: out })
    expect(deps.showSaveDialog).toHaveBeenCalledWith('cognivo-projects-7-days-2026-10-31.csv')
    const csv = readFileSync(out, 'utf8')
    expect(csv).toBe(listCsv(listProjects(db, { range: '7d' }, OPTS), 'alp'))
    expect(csv).toContain('Alpha')
    expect(csv).not.toContain('Beta')
  })

  it('writes the detail CSV with the project in the default name', async () => {
    const out = join(dir, 'detail.csv')
    const deps = fakeDeps(out)
    const r = await exportProjects(DETAIL, db, GRANTED, deps, OPTS)
    expect(r).toEqual({ ok: true, status: 'saved', path: out })
    expect(deps.showSaveDialog).toHaveBeenCalledWith('cognivo-project-alpha-7-days-2026-10-31.csv')
    const d = projectDetail(db, { range: '7d' }, 'alpha', OPTS)
    expect(readFileSync(out, 'utf8')).toBe(detailCsv(d!))
  })

  it('writes nothing when the dialog is cancelled', async () => {
    const deps = fakeDeps(null)
    expect(await exportProjects(LIST, db, GRANTED, deps, OPTS)).toEqual({
      ok: true,
      status: 'cancelled'
    })
    expect(deps.writeFile).not.toHaveBeenCalled()
  })

  it('answers not_found without opening the dialog', async () => {
    const deps = fakeDeps(join(dir, 'x.csv'))
    const r = await exportProjects({ ...DETAIL, project: 'gone' }, db, GRANTED, deps, OPTS)
    expect(r).toEqual({ ok: false, error: 'not_found' })
    expect(deps.showSaveDialog).not.toHaveBeenCalled()
  })

  it('refuses without consent before reading the input', async () => {
    const deps = fakeDeps(join(dir, 'x.csv'))
    for (const s of ['not_granted', 'revoked'] as const) {
      expect(await exportProjects('garbage', db, withStatus(s), deps, OPTS)).toEqual({
        ok: false,
        error: 'no_consent'
      })
    }
    expect(deps.showSaveDialog).not.toHaveBeenCalled()
  })

  it('rejects invalid input with a fixed message', async () => {
    const deps = fakeDeps(join(dir, 'x.csv'))
    for (const bad of [
      undefined,
      {},
      { kind: 'csv', selection: { range: '7d' } },
      { kind: 'list', selection: { range: '90d' }, search: '' },
      { kind: 'list', selection: { range: '7d' } },
      { kind: 'list', selection: { range: '7d' }, search: 'x'.repeat(201) },
      { kind: 'detail', selection: { range: '7d' }, project: '' },
      {
        kind: 'detail',
        selection: { range: 'custom', from: '2026-12-01', to: '2026-12-02' },
        project: 'a'
      }
    ]) {
      await expect(exportProjects(bad, db, GRANTED, deps, OPTS)).rejects.toThrow(
        'Invalid projects request'
      )
    }
    expect(deps.showSaveDialog).not.toHaveBeenCalled()
  })

  it('rejects with a fixed message when the file cannot be written', async () => {
    const deps = fakeDeps(join(dir, 'missing-folder', 'x.csv'))
    deps.writeFile.mockRejectedValueOnce(new Error('EACCES: /Users/someone/secret'))
    await expect(exportProjects(LIST, db, GRANTED, deps, OPTS)).rejects.toThrow(/^Export failed$/)
    expect(existsSync(join(dir, 'missing-folder'))).toBe(false)
  })
})

describe('parseProjectExportRequest', () => {
  it('clamps a custom range to today and strips extra keys', () => {
    const r = parseProjectExportRequest(
      {
        kind: 'list',
        selection: { range: 'custom', from: '2026-10-01', to: '2026-12-31' },
        search: 'a',
        extra: 1
      },
      OPTS
    )
    expect(r).toEqual({
      kind: 'list',
      selection: { range: 'custom', from: '2026-10-01', to: '2026-10-31' },
      search: 'a'
    })
  })
})

describe('exportFileName', () => {
  const at = NOW.getTime()
  const list = (selection: ProjectExportRequest['selection']): ProjectExportRequest => ({
    kind: 'list',
    selection,
    search: ''
  })
  it('names the range and local today', () => {
    expect(exportFileName(list({ range: 'today' }), at, LA)).toBe(
      'cognivo-projects-today-2026-10-31.csv'
    )
    expect(exportFileName(list({ range: '30d' }), at, LA)).toBe(
      'cognivo-projects-30-days-2026-10-31.csv'
    )
    expect(exportFileName(list({ range: 'all' }), at, LA)).toBe(
      'cognivo-projects-all-history-2026-10-31.csv'
    )
    expect(
      exportFileName(list({ range: 'custom', from: '2026-10-01', to: '2026-10-07' }), at, LA)
    ).toBe('cognivo-projects-2026-10-01-to-2026-10-07-2026-10-31.csv')
    // 20:00Z is already Nov 1 in Kolkata.
    expect(exportFileName(list({ range: '7d' }), at, 'Asia/Kolkata')).toBe(
      'cognivo-projects-7-days-2026-11-01.csv'
    )
  })

  it('makes the project name safe for a file name', () => {
    expect(safeFilePart('my app/v2: “beta”')).toBe('my-app-v2-beta')
    expect(safeFilePart('../..')).toBe('project')
    expect(safeFilePart('日本')).toBe('project')
    expect(safeFilePart('a'.repeat(80))).toHaveLength(60)
    expect(
      exportFileName(
        { kind: 'detail', selection: { range: '7d' }, project: 'Client X' },
        NOW.getTime(),
        LA
      )
    ).toBe('cognivo-project-Client-X-7-days-2026-10-31.csv')
  })
})
