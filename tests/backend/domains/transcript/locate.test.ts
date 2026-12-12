import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { locateSubagent, locateTranscript } from '../../../../src/main/domains/transcript/locate'
import { SESSION, createTranscriptEnv } from './fixture'
import type { TranscriptEnv } from './fixture'

let env: TranscriptEnv
beforeEach(() => {
  env = createTranscriptEnv()
})
afterEach(() => env.cleanup())

const setPath = (path: string): void => {
  env.db.prepare('UPDATE sessions SET source_path = ? WHERE session_id = ?').run(path, SESSION)
}

describe('locateTranscript', () => {
  it('opens the stored file and reports its size and mtime', async () => {
    const r = await locateTranscript(env.db, SESSION, [env.root])
    if (!r.ok) throw new Error(r.reason)
    expect(r.size).toBeGreaterThan(0)
    expect(r.mtimeMs).toBeGreaterThan(0)
    await r.handle.close()
  })

  it('says file_missing when the file is gone, or the session unknown', async () => {
    rmSync(env.mainFile)
    expect(await locateTranscript(env.db, SESSION, [env.root])).toEqual({
      ok: false,
      reason: 'file_missing'
    })
    expect(await locateTranscript(env.db, 'nope', [env.root])).toEqual({
      ok: false,
      reason: 'file_missing'
    })
  })

  it('says outside_sources for a symlink that leads out of the source folder', async () => {
    const outside = join(env.dir, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'real.jsonl'), '{}\n')
    const link = join(env.root, 'link.jsonl')
    symlinkSync(join(outside, 'real.jsonl'), link)
    setPath(link)
    expect(await locateTranscript(env.db, SESSION, [env.root])).toEqual({
      ok: false,
      reason: 'outside_sources'
    })
    // Not a source at all.
    setPath(join(outside, 'real.jsonl'))
    expect(await locateTranscript(env.db, SESSION, [env.root])).toMatchObject({
      reason: 'outside_sources'
    })
  })

  it('says unreadable for a directory and a pipe', async () => {
    const dir = join(env.root, 'adir')
    mkdirSync(dir)
    setPath(dir)
    expect(await locateTranscript(env.db, SESSION, [env.root])).toEqual({
      ok: false,
      reason: 'unreadable'
    })
    const fifo = join(env.root, 'pipe.jsonl')
    execFileSync('mkfifo', [fifo])
    setPath(fifo)
    expect(await locateTranscript(env.db, SESSION, [env.root])).toEqual({
      ok: false,
      reason: 'unreadable'
    })
  })
})

describe('locateSubagent', () => {
  it('finds the stored agent file by id', async () => {
    const r = await locateSubagent(env.db, SESSION, 'ag1', [env.root])
    expect(r.ok).toBe(true)
    if (r.ok) await r.handle.close()
    expect(await locateSubagent(env.db, SESSION, 'other', [env.root])).toEqual({
      ok: false,
      reason: 'file_missing'
    })
  })
})
