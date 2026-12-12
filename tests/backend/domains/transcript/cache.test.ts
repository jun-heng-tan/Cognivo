import { appendFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearTranscripts,
  evictSession,
  getTranscript
} from '../../../../src/main/domains/transcript/cache'
import { SESSION, createTranscriptEnv } from './fixture'
import type { TranscriptEnv } from './fixture'

let env: TranscriptEnv
beforeEach(() => {
  clearTranscripts()
  env = createTranscriptEnv()
  for (const id of ['s2', 's3']) {
    const path = join(env.root, '-home-test-project', `${id}.jsonl`)
    copyFileSync(env.mainFile, path)
    env.db
      .prepare(
        "INSERT INTO sessions (session_id, cwd, started_at, ended_at, source_path) VALUES (?, '/x', 'a', 'b', ?)"
      )
      .run(id, path)
  }
})
afterEach(() => env.cleanup())

const get = async (id = SESSION) => {
  const r = await getTranscript(env.db, id, [env.root], env.log)
  if (r.status !== 'ok') throw new Error(r.reason)
  return r.transcript
}
const builds = (): number => env.logged.filter((l) => l.includes('transcript.build"')).length

describe('transcript cache', () => {
  it('serves the second request from memory', async () => {
    const a = await get()
    expect(await get()).toBe(a)
    expect(builds()).toBe(1)
  })

  it('keeps the last two sessions and drops the oldest', async () => {
    const a = await get()
    const b = await get('s2')
    await get('s3')
    expect(await get('s2')).toBe(b)
    expect(await get()).not.toBe(a) // evicted: rebuilt
  })

  it('rebuilds when the file size or mtime changes, without keeping the old version', async () => {
    const a = await get()
    appendFileSync(env.mainFile, '\n')
    const b = await get()
    expect(b).not.toBe(a)
    await get('s2')
    expect(await get()).toBe(b) // the old version did not take a slot
  })

  it('rebuilds when the database changed since (a sync landed)', async () => {
    const a = await get()
    // data_version moves when another connection commits.
    const { default: Database } = await import('better-sqlite3')
    const other = new Database(join(env.dir, 'test.db'))
    other.prepare("UPDATE tool_events SET is_error = 1 WHERE tool_use_id = 'toolu_read'").run()
    other.close()
    expect(await get()).not.toBe(a)
  })

  it('builds once for concurrent requests', async () => {
    const [a, b] = await Promise.all([get(), get()])
    expect(a).toBe(b)
    expect(builds()).toBe(1)
  })

  it('forgets everything on clear and a session on evict', async () => {
    const a = await get()
    clearTranscripts()
    const b = await get()
    expect(b).not.toBe(a)
    evictSession(SESSION)
    expect(await get()).not.toBe(b)
  })

  it('reports a missing file with its reason and holds nothing for it', async () => {
    await get()
    const { rmSync } = await import('node:fs')
    rmSync(env.mainFile)
    expect(await getTranscript(env.db, SESSION, [env.root], env.log)).toEqual({
      status: 'missing',
      reason: 'file_missing'
    })
  })
})
