// Finds Claude Code's own history file for a session and opens it for reading. Paths come from the database
// (sessions.source_path, source_files), never from the renderer, and a file is read only when it is a regular file
// inside a configured source folder. Nothing here is logged: paths stay out of every log.
import type Database from 'better-sqlite3'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { basename, sep } from 'node:path'
import type { TranscriptMissingReason } from '../../shared/ipc-contract'

export const inside = (path: string, root: string): boolean =>
  path.startsWith(root.endsWith(sep) ? root : root + sep)

/** The source folders with symlinks resolved; a folder that cannot be resolved is dropped. */
export async function resolveRoots(sourceRoots: string[]): Promise<string[]> {
  return (await Promise.all(sourceRoots.map((r) => realpath(r).catch(() => null)))).filter(
    (r): r is string => r !== null
  )
}

export type Located =
  | { ok: true; handle: FileHandle; path: string; size: number; mtimeMs: number }
  | { ok: false; reason: TranscriptMissingReason }

const NOT_THERE = new Set(['ENOENT', 'ENOTDIR'])
const reasonOf = (e: unknown): TranscriptMissingReason =>
  typeof e === 'object' && e !== null && NOT_THERE.has((e as { code?: string }).code ?? '')
    ? 'file_missing'
    : 'unreadable'

/** Opens `path` read-only when its real location is inside a root. The caller closes the handle. */
export async function openInside(path: string, roots: string[]): Promise<Located> {
  let real: string
  try {
    real = await realpath(path)
  } catch (e) {
    return { ok: false, reason: reasonOf(e) }
  }
  if (!roots.some((r) => inside(real, r))) return { ok: false, reason: 'outside_sources' }
  let handle: FileHandle | undefined
  try {
    // O_NONBLOCK so a pipe cannot hold the open; its type is checked on the handle that is read. O_NOFOLLOW so a
    // symlink swapped in after the realpath check is refused rather than followed out of the root.
    handle = await open(
      real,
      constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)
    )
    const st = await handle.stat()
    if (!st.isFile()) {
      await handle.close()
      return { ok: false, reason: 'unreadable' }
    }
    return { ok: true, handle, path: real, size: st.size, mtimeMs: st.mtimeMs }
  } catch (e) {
    await handle?.close().catch(() => undefined)
    return { ok: false, reason: reasonOf(e) }
  }
}

/** The session's main history file, from the stored source path. */
export async function locateTranscript(
  db: Database.Database,
  sessionId: string,
  sourceRoots: string[]
): Promise<Located> {
  const row = db.prepare('SELECT source_path FROM sessions WHERE session_id = ?').get(sessionId) as
    { source_path: string } | undefined
  if (!row) return { ok: false, reason: 'file_missing' }
  return openInside(row.source_path, await resolveRoots(sourceRoots))
}

/** A subagent's history file: the stored `agent-<id>.jsonl` of the session; the first one that opens wins. */
export async function locateSubagent(
  db: Database.Database,
  sessionId: string,
  agentId: string,
  sourceRoots: string[]
): Promise<Located> {
  const files = db
    .prepare("SELECT path FROM source_files WHERE session_id = ? AND kind = 'subagent'")
    .all(sessionId) as { path: string }[]
  const roots = await resolveRoots(sourceRoots)
  let last: Located = { ok: false, reason: 'file_missing' }
  for (const { path } of files) {
    if (basename(path) !== `agent-${agentId}.jsonl`) continue
    last = await openInside(path, roots)
    if (last.ok) return last
  }
  return last
}
