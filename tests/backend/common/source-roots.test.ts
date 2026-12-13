import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inside, resolveRoots } from '../../../src/main/common/source-roots'

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'roots-')))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('inside', () => {
  it('accepts a path under the root and refuses a sibling that shares the prefix', () => {
    expect(inside('/a/b/c.jsonl', '/a/b')).toBe(true)
    expect(inside('/a/b/c.jsonl', '/a/b/')).toBe(true)
    expect(inside('/a/bc/c.jsonl', '/a/b')).toBe(false)
    expect(inside('/a/b', '/a/b')).toBe(false)
  })
})

describe('resolveRoots', () => {
  it('resolves symlinks and drops folders that do not exist', async () => {
    const real = join(dir, 'real')
    mkdirSync(real)
    symlinkSync(real, join(dir, 'link'))
    const roots = await resolveRoots([join(dir, 'link'), join(dir, 'missing')])
    expect(roots).toEqual([real])
  })
})
