// Test helper: writes synthetic Claude Code history (no real content) under `root`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Writes `files` session files of about `bytesPerFile` bytes each. Returns the total bytes written. */
export function writeSyntheticHistory(root: string, files: number, bytesPerFile: number): number {
  const proj = join(root, '-synthetic-proj')
  mkdirSync(proj, { recursive: true })
  const pad = 'x'.repeat(600)
  let total = 0
  for (let f = 0; f < files; f++) {
    const sid = `sess-${String(f).padStart(4, '0')}`
    const out: string[] = []
    let bytes = 0
    for (let i = 0; bytes < bytesPerFile; i++) {
      const base = {
        sessionId: sid,
        version: '2.1.308',
        timestamp: new Date(1.7e12 + i * 1000).toISOString()
      }
      const a = JSON.stringify({
        ...base,
        type: 'assistant',
        message: {
          id: `msg_${sid}_${Math.floor(i / 2)}`,
          model: 'claude-sonnet-5-5',
          content: [
            {
              type: 'tool_use',
              id: `tu_${sid}_${i}`,
              name: 'Read',
              input: { file_path: `/a/${i}`, pad }
            }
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
        uuid: `u_${sid}_${i}`,
        message: { content: [{ type: 'tool_result', tool_use_id: `tu_${sid}_${i}`, content: pad }] }
      })
      out.push(a, u)
      bytes += a.length + u.length + 2
    }
    writeFileSync(join(proj, `${sid}.jsonl`), out.join('\n') + '\n')
    total += bytes
  }
  return total
}

/**
 * Writes one session file of `turns` typed prompts, each followed by `callsPerTurn` tool calls (one response) with
 * about `outputBytes` of output each. Returns the bytes written.
 */
export function writeSyntheticTranscript(
  path: string,
  sessionId: string,
  turns: number,
  callsPerTurn = 3,
  outputBytes = 1024
): number {
  const out: string[] = []
  const output = 'o'.repeat(outputBytes)
  const stamp = (n: number): string => new Date(1.7e12 + n * 1000).toISOString()
  let n = 0
  for (let t = 0; t < turns; t++) {
    const base = { sessionId, version: '2.1.308' }
    out.push(
      JSON.stringify({
        ...base,
        type: 'user',
        uuid: `${sessionId}_p${t}`,
        timestamp: stamp(n++),
        origin: { kind: 'human' },
        message: { role: 'user', content: `synthetic prompt ${t} findme${t % 10}` }
      })
    )
    for (let c = 0; c < callsPerTurn; c++) {
      const id = `tu_${t}_${c}`
      out.push(
        JSON.stringify({
          ...base,
          type: 'assistant',
          uuid: `${sessionId}_a${t}_${c}`,
          timestamp: stamp(n++),
          message: {
            id: `msg_${t}_${c}`,
            model: 'claude-sonnet-5-5',
            content: [
              { type: 'text', text: `reply ${t} ${c}` },
              { type: 'tool_use', id, name: 'Read', input: { file_path: `/a/${t}/${c}` } }
            ],
            usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 5 }
          }
        }),
        JSON.stringify({
          ...base,
          type: 'user',
          uuid: `${sessionId}_r${t}_${c}`,
          timestamp: stamp(n++),
          message: { content: [{ type: 'tool_result', tool_use_id: id, content: output }] }
        })
      )
    }
  }
  const body = out.join('\n') + '\n'
  writeFileSync(path, body)
  return body.length
}
