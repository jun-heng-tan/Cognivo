// Perf sanity: ~50 MB of synthetic lines. Run: npm run test:perf (not part of the default test run).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { importHistory } from '../../src/main/domains/importer'
import { openStore } from '../../src/main/store/connection'

it('imports ~50 MB and logs throughput', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cognivo-perf-'))
  try {
    const proj = join(dir, 'projects', 'p')
    mkdirSync(proj, { recursive: true })
    const pad = 'x'.repeat(600)
    const out: string[] = []
    let bytes = 0
    for (let i = 0; bytes < 50 * 1024 * 1024; i++) {
      const base = {
        sessionId: 's1',
        version: '2.1.308',
        timestamp: new Date(1.7e12 + i * 1000).toISOString()
      }
      const a = JSON.stringify({
        ...base,
        type: 'assistant',
        message: {
          id: `msg_${Math.floor(i / 2)}`,
          model: 'claude-sonnet-5-5',
          content: [
            { type: 'tool_use', id: `tu_${i}`, name: 'Read', input: { file_path: `/a/${i}`, pad } }
          ],
          usage: {
            input_tokens: 10,
            output_tokens: 20,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 5
          }
        }
      })
      const u = JSON.stringify({
        ...base,
        type: 'user',
        uuid: `u${i}`,
        message: { content: [{ type: 'tool_result', tool_use_id: `tu_${i}`, content: pad }] }
      })
      out.push(a, u)
      bytes += a.length + u.length + 2
    }
    writeFileSync(join(proj, 's1.jsonl'), out.join('\n') + '\n')
    const db = openStore(join(dir, 'perf.db'))
    const t = Date.now()
    const s = importHistory(db, { sources: [join(dir, 'projects')] })
    const sec = (Date.now() - t) / 1000
    console.log(
      `PERF ${(bytes / 1048576).toFixed(1)} MB in ${sec.toFixed(2)} s = ${(bytes / 1048576 / sec).toFixed(1)} MB/s, ${out.length} lines, ${s.toolEventsUpserted} tool events`
    )
    expect(s.errorLineCount).toBe(0)
    db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 300_000)
