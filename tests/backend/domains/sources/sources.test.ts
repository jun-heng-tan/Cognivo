import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  defaultSourcePath,
  normalisePath,
  resolveSourceRoot
} from '../../../../src/main/domains/sources/paths'
import { sourceStatus } from '../../../../src/main/domains/sources/status'
import { validateSource } from '../../../../src/main/domains/sources/validate'

let tmp: string
let home: string
const opts = () => ({ homedir: home, cwd: tmp })
const touch = (p: string) => {
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, '{}\n')
}

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'sources-')))
  home = join(tmp, 'home')
  mkdirSync(home)
})
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('normalisePath', () => {
  it('expands ~, resolves relative, strips trailing slash, trims', () => {
    expect(normalisePath('~/.claude/', opts())).toBe(join(home, '.claude'))
    expect(normalisePath('~', opts())).toBe(home)
    expect(normalisePath('  rel/dir//  ', opts())).toBe(join(tmp, 'rel', 'dir'))
    expect(normalisePath(`${tmp}/a/../b/`, opts())).toBe(join(tmp, 'b'))
  })
  it('rejects empty', () => {
    expect(normalisePath('   ', opts())).toBeNull()
    expect(normalisePath('', opts())).toBeNull()
  })
})

describe('resolveSourceRoot', () => {
  it('claude_dir: <path>/projects when it exists', () => {
    mkdirSync(join(tmp, 'c', 'projects'), { recursive: true })
    expect(resolveSourceRoot(join(tmp, 'c'))).toEqual({
      root: join(tmp, 'c', 'projects'),
      kind: 'claude_dir'
    })
  })
  it('projects_dir: the path itself named projects', () => {
    mkdirSync(join(tmp, 'x', 'projects'), { recursive: true })
    expect(resolveSourceRoot(join(tmp, 'x', 'projects'))).toEqual({
      root: join(tmp, 'x', 'projects'),
      kind: 'projects_dir'
    })
  })
  it('jsonl_dir: directly contains .jsonl', () => {
    touch(join(tmp, 'j', 'a.jsonl'))
    expect(resolveSourceRoot(join(tmp, 'j'))).toEqual({ root: join(tmp, 'j'), kind: 'jsonl_dir' })
  })
  it('falls back to <path>/projects when missing or empty', () => {
    mkdirSync(join(tmp, 'e'))
    expect(resolveSourceRoot(join(tmp, 'e')).root).toBe(join(tmp, 'e', 'projects'))
    expect(resolveSourceRoot(join(tmp, 'nope')).root).toBe(join(tmp, 'nope', 'projects'))
  })
})

describe('defaultSourcePath', () => {
  it('uses CLAUDE_CONFIG_DIR when set and non-empty', () => {
    expect(defaultSourcePath({ CLAUDE_CONFIG_DIR: '/custom/c' }, '/h')).toBe('/custom/c')
  })
  it('falls back to ~/.claude', () => {
    expect(defaultSourcePath({}, '/h')).toBe(join('/h', '.claude'))
    expect(defaultSourcePath({ CLAUDE_CONFIG_DIR: '' }, '/h')).toBe(join('/h', '.claude'))
  })
})

describe('sourceStatus', () => {
  it('counts .jsonl recursively under the resolved root only', () => {
    touch(join(tmp, 'c', 'projects', 'p1', 'a.jsonl'))
    touch(join(tmp, 'c', 'projects', 'p1', 'sub', 'b.jsonl'))
    touch(join(tmp, 'c', 'projects', 'p2', 'c.txt'))
    touch(join(tmp, 'c', 'other.jsonl'))
    expect(sourceStatus(join(tmp, 'c'))).toEqual({ status: 'found', sessionFiles: 2 })
  })
  it('no_history when the projects folder has no .jsonl; not_found when missing', () => {
    mkdirSync(join(tmp, 'c', 'projects'), { recursive: true })
    expect(sourceStatus(join(tmp, 'c'))).toEqual({ status: 'no_history', sessionFiles: 0 })
    expect(sourceStatus(join(tmp, 'gone'))).toEqual({ status: 'not_found', sessionFiles: 0 })
  })
  it('no_history when the folder exists but has no projects folder', () => {
    mkdirSync(join(tmp, 'd'), { recursive: true })
    expect(sourceStatus(join(tmp, 'd'))).toEqual({ status: 'no_history', sessionFiles: 0 })
  })
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'unreadable counts as not_found',
    () => {
      mkdirSync(join(tmp, 'u', 'projects'), { recursive: true })
      chmodSync(join(tmp, 'u'), 0o000)
      try {
        expect(sourceStatus(join(tmp, 'u')).status).toBe('not_found')
      } finally {
        chmodSync(join(tmp, 'u'), 0o755)
      }
    }
  )
})

describe('validateSource', () => {
  const v = (input: string, existing: string[] = []) => validateSource(input, existing, opts())

  it('empty is an error', () => {
    expect(v('  ')).toMatchObject({ level: 'error', code: 'empty' })
  })
  it('ok with history', () => {
    touch(join(tmp, 'c', 'projects', 'p', 'a.jsonl'))
    expect(v(join(tmp, 'c'))).toMatchObject({
      level: 'ok',
      code: 'ok',
      normalised: join(tmp, 'c'),
      resolvedRoot: join(tmp, 'c', 'projects')
    })
  })
  it('not_found warning', () => {
    expect(v(join(tmp, 'missing'))).toMatchObject({ level: 'warning', code: 'not_found' })
  })
  it('no_history warning when folder exists without .jsonl', () => {
    mkdirSync(join(tmp, 'c', 'projects'), { recursive: true })
    expect(v(join(tmp, 'c'))).toMatchObject({ level: 'warning', code: 'no_history' })
  })
  it('duplicate: same path, trailing slash, ~ form, and path vs its projects root', () => {
    mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
    const a = join(home, '.claude')
    expect(v(a, [a]).code).toBe('duplicate')
    expect(v('~/.claude/', [a]).code).toBe('duplicate')
    expect(v(join(a, 'projects'), [a]).code).toBe('duplicate')
    expect(v(join(a, 'projects'), [a])).toMatchObject({ level: 'error' })
  })
  it('nested in either direction', () => {
    mkdirSync(join(tmp, 'a', 'b', 'c'), { recursive: true })
    expect(v(join(tmp, 'a', 'b', 'c'), [join(tmp, 'a', 'b')])).toMatchObject({
      level: 'error',
      code: 'nested'
    })
    expect(v(join(tmp, 'a', 'b'), [join(tmp, 'a', 'b', 'c')]).code).toBe('nested')
  })
  it('/a/b vs /a/bc is not nested', () => {
    mkdirSync(join(tmp, 'a', 'b'), { recursive: true })
    mkdirSync(join(tmp, 'a', 'bc'), { recursive: true })
    expect(v(join(tmp, 'a', 'bc'), [join(tmp, 'a', 'b')]).level).toBe('warning')
    expect(v(join(tmp, 'a', 'bc'), [join(tmp, 'a', 'b')]).code).toBe('no_history')
  })
  it.skipIf(process.platform === 'win32')('symlink to an existing source is a duplicate', () => {
    mkdirSync(join(tmp, 'real', 'projects'), { recursive: true })
    symlinkSync(join(tmp, 'real'), join(tmp, 'link'))
    expect(v(join(tmp, 'link'), [join(tmp, 'real')]).code).toBe('duplicate')
  })
  it.skipIf(process.platform === 'win32')('symlink into an existing source is nested', () => {
    mkdirSync(join(tmp, 'real', 'sub'), { recursive: true })
    symlinkSync(join(tmp, 'real', 'sub'), join(tmp, 'link'))
    expect(v(join(tmp, 'link'), [join(tmp, 'real')]).code).toBe('nested')
  })
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'unreadable is a not_found warning',
    () => {
      mkdirSync(join(tmp, 'u', 'projects'), { recursive: true })
      chmodSync(join(tmp, 'u'), 0o000)
      try {
        expect(v(join(tmp, 'u'))).toMatchObject({ level: 'warning', code: 'not_found' })
      } finally {
        chmodSync(join(tmp, 'u'), 0o755)
      }
    }
  )
})
