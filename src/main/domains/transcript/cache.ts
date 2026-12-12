// In-memory cache of built transcripts (D26): the last two sessions, in main only, never written to disk.
// The key holds the file's real path, size and mtime, so an edited file is rebuilt, plus the database's data
// version, so a sync that lands after the file was read (figures, outcomes, costs) is picked up too.
import type Database from 'better-sqlite3'
import type { TranscriptMissingReason } from '@shared/ipc-contract'
import { code } from '@shared/log-types'
import type { ScopedLogger } from '@main/logging/logger'
import { buildTranscript } from './build'
import type { Transcript } from './build'
import { locateTranscript } from './locate'

// The existence check lives in the store; ipc/ reaches it through this module, next to the eviction it triggers.
export { sessionExists } from '@main/store/repositories/sessions'

const MAX_ENTRIES = 2

export type TranscriptResult =
  { status: 'ok'; transcript: Transcript } | { status: 'missing'; reason: TranscriptMissingReason }

// Insertion order is recency order: a hit re-inserts its entry.
const cache = new Map<string, { sessionId: string; transcript: Transcript }>()
const building = new Map<string, Promise<Transcript>>()
// Bumped when a session is evicted, so a build that started before cannot put its result back.
const generation = new Map<string, number>()
let epoch = 0

/** Drops what is cached for one session (it is gone, or its data was removed). */
export function evictSession(sessionId: string): void {
  for (const [key, v] of cache) if (v.sessionId === sessionId) cache.delete(key)
  // A later call must not join a build that started before the eviction.
  for (const key of building.keys()) if (key.startsWith(sessionId + '\0')) building.delete(key)
  generation.set(sessionId, (generation.get(sessionId) ?? 0) + 1)
}

/** Drops everything (consent revoked, database deleted or reset, retention applied). */
export function clearTranscripts(): void {
  cache.clear()
  building.clear()
  epoch++
}

/** The transcript of a session, built once however many calls ask at the same time. Never throws. */
export async function getTranscript(
  db: Database.Database,
  sessionId: string,
  sourceRoots: string[],
  log: ScopedLogger
): Promise<TranscriptResult> {
  const file = await locateTranscript(db, sessionId, sourceRoots)
  if (!file.ok) {
    // The file is gone or unusable: nothing from it may stay in memory.
    evictSession(sessionId)
    return { status: 'missing', reason: file.reason }
  }
  const dataVersion = db.pragma('data_version', { simple: true }) as number
  const key = [sessionId, file.path, file.size, file.mtimeMs, dataVersion].join('\0')
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    await file.handle.close().catch(() => undefined)
    return { status: 'ok', transcript: hit.transcript }
  }
  let pending = building.get(key)
  if (!pending) {
    const stamp = { epoch, generation: generation.get(sessionId) ?? 0 }
    pending = buildTranscript(db, sessionId, file, log)
      .then((transcript) => {
        // A newer version of this session replaces the older one rather than taking a second slot.
        if (epoch === stamp.epoch && (generation.get(sessionId) ?? 0) === stamp.generation) {
          for (const [k, v] of cache) if (v.sessionId === sessionId) cache.delete(k)
          cache.set(key, { sessionId, transcript })
          while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string)
        }
        return transcript
      })
      .finally(() => {
        if (building.get(key) === pending) building.delete(key)
        return file.handle.close().catch(() => undefined)
      })
    building.set(key, pending)
  } else {
    await file.handle.close().catch(() => undefined)
  }
  try {
    return { status: 'ok', transcript: await pending }
  } catch (e) {
    const c = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined
    log.error('transcript.build_failed', undefined, {
      code: code(typeof c === 'string' && /^[A-Z0-9_]{1,40}$/.test(c) ? c : 'build_failed')
    })
    return { status: 'missing', reason: 'unreadable' }
  }
}
