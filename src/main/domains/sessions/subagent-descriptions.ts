// Reads subagent descriptions from Claude Code's agent-<id>.meta.json files when a detail is opened.
// Held in memory only: never stored, never logged. Paths come from source_files, never from the renderer, and are
// read only as regular files inside a configured source folder.
import type Database from 'better-sqlite3'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import { agentMetaPath, MAX_AGENT_META_BYTES } from '@main/domains/importer/import'
import { parseAgentDescription } from '@main/domains/importer/parser'
import { inside, resolveRoots } from '@main/domains/transcript/locate'

const MAX_DESCRIPTION = 300

async function readDescription(historyPath: string, roots: string[]): Promise<string | null> {
  try {
    const path = await realpath(agentMetaPath(historyPath))
    if (!roots.some((r) => inside(path, r))) return null
    // O_NONBLOCK so a pipe cannot hold the open; its type is checked on the handle that is read.
    const file = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
    try {
      const st = await file.stat()
      if (!st.isFile() || st.size > MAX_AGENT_META_BYTES) return null
      return parseAgentDescription(await file.readFile('utf8'))?.slice(0, MAX_DESCRIPTION) ?? null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

/** Description by agent id; null when its file is missing, unreadable or has none. */
export async function readSubagentDescriptions(
  db: Database.Database,
  sessionId: string,
  sourceRoots: string[]
): Promise<Record<string, string | null>> {
  const files = db
    .prepare("SELECT path FROM source_files WHERE session_id = ? AND kind = 'subagent'")
    .all(sessionId) as { path: string }[]
  const roots = await resolveRoots(sourceRoots)
  const out: Record<string, string | null> = {}
  for (const { path } of files) {
    const agentId = /^agent-(.+)\.jsonl$/.exec(basename(path))?.[1]
    if (agentId === undefined) continue
    // The same run can be under two sources; the first description found wins.
    out[agentId] ??= await readDescription(path, roots)
  }
  return out
}
