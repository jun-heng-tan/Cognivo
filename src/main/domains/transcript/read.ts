// Streams a history file line by line. Text stays in memory in main: nothing here writes or logs a record.
import type { FileHandle } from 'node:fs/promises'
import { createInterface } from 'node:readline'

export interface ReadStats {
  /** Non-empty lines read. */
  lines: number
  /** Lines that were not JSON or not an object; skipped. */
  badLines: number
}

/** Calls `onRecord` for every line that parses to an object, in file order. No size cap. */
export async function readRecords(
  handle: FileHandle,
  onRecord: (rec: Record<string, unknown>) => void
): Promise<ReadStats> {
  const stats: ReadStats = { lines: 0, badLines: 0 }
  const rl = createInterface({
    input: handle.createReadStream({ encoding: 'utf8', autoClose: false }),
    crlfDelay: Infinity
  })
  for await (const line of rl) {
    if (line.trim() === '') continue
    stats.lines++
    let rec: unknown
    try {
      rec = JSON.parse(line)
    } catch {
      stats.badLines++
      continue
    }
    if (typeof rec !== 'object' || rec === null || Array.isArray(rec)) {
      stats.badLines++
      continue
    }
    onRecord(rec as Record<string, unknown>)
  }
  return stats
}
