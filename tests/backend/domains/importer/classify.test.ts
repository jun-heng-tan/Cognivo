import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  classifyRecord,
  isTypedPrompt,
  parseLine
} from '../../../../src/main/domains/importer/parser'
import type { Classified } from '../../../../src/main/domains/importer/parser'

const human = { origin: { kind: 'human' } }
const user = (content: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'user',
  uuid: 'u1',
  timestamp: '2026-10-01T10:00:00.000Z',
  message: { role: 'user', content },
  ...extra
})
const one = (rec: unknown): Classified => {
  const items = classifyRecord(rec)
  expect(items).toHaveLength(1)
  return items[0]
}

describe('classifyRecord', () => {
  it('classifies a typed prompt', () => {
    expect(one(user('hello', human))).toEqual({
      kind: 'prompt',
      at: '2026-10-01T10:00:00.000Z',
      text: 'hello'
    })
  })

  it('classifies slash commands with their name and args, and their output separately', () => {
    expect(
      one(user('<command-name>/model</command-name>\n<command-args>opus</command-args>'))
    ).toMatchObject({ kind: 'slash', command: '/model', args: 'opus', output: null })
    // Skill and custom commands put <command-message> first.
    expect(
      one(
        user(
          '<command-message>graphify</command-message>\n<command-name>/graphify</command-name>\n<command-args>src</command-args>',
          human
        )
      )
    ).toMatchObject({ kind: 'slash', command: '/graphify', args: 'src', output: null })
    expect(one(user('<local-command-stdout>Set model</local-command-stdout>'))).toMatchObject({
      kind: 'slash',
      command: null,
      output: 'Set model'
    })
    expect(one(user('<local-command-stderr>oops</local-command-stderr>'))).toMatchObject({
      kind: 'slash',
      output: 'oops'
    })
  })

  it('classifies a task notification', () => {
    expect(one(user('<task-notification>done</task-notification>'))).toMatchObject({
      kind: 'notification'
    })
  })

  it('classifies allowlisted wrappers, isMeta and list content as injected', () => {
    expect(one(user('<system-reminder>x</system-reminder>'))).toMatchObject({
      kind: 'injected',
      label: 'system-reminder'
    })
    expect(
      one(
        user('<system-reminder>a</system-reminder>\n<local-command-caveat>b</local-command-caveat>')
      )
    ).toMatchObject({ kind: 'injected', label: 'system-reminder' })
    expect(one(user('anything', { isMeta: true }))).toMatchObject({ kind: 'injected' })
    expect(one(user([{ type: 'image', source: {} }]))).toMatchObject({ kind: 'injected' })
    expect(one(user('[Request interrupted by user for tool use]'))).toMatchObject({
      kind: 'injected',
      label: 'interrupted'
    })
  })

  it('classifies a compaction summary and a compact boundary', () => {
    expect(one(user('summary text', { isCompactSummary: true }))).toMatchObject({
      kind: 'compaction',
      isSummary: true,
      summary: 'summary text'
    })
    expect(
      one({
        type: 'system',
        subtype: 'compact_boundary',
        compactMetadata: { trigger: 'auto', preTokens: 10, postTokens: 2 }
      })
    ).toMatchObject({ kind: 'compaction', isSummary: false, trigger: 'auto', preTokens: 10 })
  })

  it('classifies tool results, one per block', () => {
    const items = classifyRecord(
      user([
        { type: 'tool_result', tool_use_id: 'a', content: 'out', is_error: true },
        { type: 'tool_result', tool_use_id: 'b', content: [{ type: 'text', text: 'two' }] }
      ])
    )
    expect(items).toMatchObject([
      { kind: 'tool_result', toolUseId: 'a', isError: true, text: 'out' },
      { kind: 'tool_result', toolUseId: 'b', isError: null, text: 'two' }
    ])
  })

  it('classifies assistant blocks one entry each, and other system records as system', () => {
    const items = classifyRecord({
      type: 'assistant',
      message: {
        id: 'm',
        content: [
          { type: 'thinking', thinking: 't' },
          { type: 'text', text: 'x' },
          { type: 'tool_use', id: 'c1', name: 'Read', input: { file_path: '/a' } }
        ]
      }
    })
    expect(items.map((i) => i.kind)).toEqual(['thinking', 'text', 'tool_call'])
    expect(one({ type: 'system', subtype: 'turn_duration' })).toMatchObject({
      kind: 'system',
      subtype: 'turn_duration'
    })
  })

  it('drops record types the parser skips', () => {
    expect(classifyRecord({ type: 'attachment' })).toEqual([])
    expect(classifyRecord({ type: 'file-history-snapshot' })).toEqual([])
    expect(classifyRecord('x')).toEqual([])
  })

  it('keeps an unknown tag or mixed wrapper and typed text as a prompt', () => {
    expect(one(user('<weird-tag>x</weird-tag>', human))).toMatchObject({ kind: 'prompt' })
    expect(one(user('<system-reminder>x</system-reminder>\nplease do this', human))).toMatchObject({
      kind: 'prompt'
    })
    // Not a typed prompt (no human origin): still shown as a prompt.
    expect(one(user('plain text'))).toMatchObject({ kind: 'prompt' })
    expect(isTypedPrompt(user('plain text'))).toBe(false)
  })

  it('leaves turns to isTypedPrompt, whatever kind the record is shown as', () => {
    // As Claude Code writes them: a skill command has a human origin, a built-in command and a notification do not.
    const skill = user(
      '<command-message>graphify</command-message>\n<command-name>/graphify</command-name>',
      human
    )
    expect(one(skill).kind).toBe('slash')
    expect(isTypedPrompt(skill)).toBe(true)
    const builtIn = user('<command-name>/model</command-name>')
    expect(one(builtIn).kind).toBe('slash')
    expect(isTypedPrompt(builtIn)).toBe(false)
    const note = user('<task-notification>x</task-notification>', {
      origin: { kind: 'task-notification' }
    })
    expect(one(note).kind).toBe('notification')
    expect(isTypedPrompt(note)).toBe(false)
    expect(isTypedPrompt(user('x', { isMeta: true, ...human }))).toBe(false)
  })
})

describe('isTypedPrompt', () => {
  it('needs a human origin, string content, no isMeta and a uuid', () => {
    expect(isTypedPrompt(user('x', human))).toBe(true)
    expect(isTypedPrompt(user('x'))).toBe(false)
    expect(isTypedPrompt(user([{ type: 'text', text: 'x' }], human))).toBe(false)
    expect(isTypedPrompt(user('x', { ...human, isMeta: true }))).toBe(false)
    expect(isTypedPrompt(user('x', { ...human, uuid: undefined }))).toBe(false)
    expect(isTypedPrompt(null)).toBe(false)
  })

  it('agrees with the parser emitting human_prompt, for every user record in every fixture', () => {
    const dir = join(__dirname, '..', '..', '..', 'fixtures')
    let checked = 0
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.jsonl'))) {
      for (const line of readFileSync(join(dir, name), 'utf8').split('\n')) {
        let rec: unknown
        try {
          rec = JSON.parse(line)
        } catch {
          continue
        }
        if ((rec as { type?: unknown })?.type !== 'user') continue
        const parsed = parseLine(line, { fileKind: 'session', sessionId: 's' })
        const emitted =
          parsed.kind === 'parsed' && parsed.records.some((r) => r.kind === 'human_prompt')
        expect(isTypedPrompt(rec), `${name}: ${line.slice(0, 40)}`).toBe(emitted)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(10)
  })
})
