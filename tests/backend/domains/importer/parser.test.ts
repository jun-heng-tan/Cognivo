import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hashPath,
  isDriftReason,
  isTestedVersion,
  parseAgentMeta,
  parseLine,
  type ApiUsageRecord,
  type ParseContext,
  type ParsedRecord
} from '../../../../src/main/domains/importer/parser'

const fx = (n: string): string[] =>
  readFileSync(join(__dirname, '../../../fixtures', n), 'utf8')
    .split('\n')
    .filter(Boolean)
const sessionCtx: ParseContext = { fileKind: 'session', sessionId: 'sess-0001' }
const subCtx: ParseContext = { fileKind: 'subagent', sessionId: 'sess-0001', agentId: 'agent-xyz' }

function all(lines: string[], ctx: ParseContext) {
  const results = lines.map((l) => parseLine(l, ctx))
  const records: ParsedRecord[] = []
  for (const r of results) if (r.kind === 'parsed') records.push(...r.records)
  return { results, records }
}
const of = <K extends ParsedRecord['kind']>(recs: ParsedRecord[], k: K) =>
  recs.filter((r): r is Extract<ParsedRecord, { kind: K }> => r.kind === k)

describe('parser', () => {
  const { results, records } = all(fx('sample-session-2.1.308.jsonl'), sessionCtx)

  it('returns one api_usage per assistant record with full token fields', () => {
    const usage = of(records, 'api_usage')
    expect(usage).toHaveLength(3)
    expect(new Set(usage.map((u) => u.messageId))).toEqual(new Set(['msg_A']))
    const u = usage[0] as ApiUsageRecord
    expect(u).toMatchObject({
      model: 'claude-sonnet-5-5',
      inputTokens: 100,
      outputTokens: 50,
      cacheCreationTokens: 30,
      cacheCreation5mTokens: 10,
      cacheCreation1hTokens: 20,
      cacheReadTokens: 20,
      thinkingTokens: 10,
      webSearchRequests: 0,
      webFetchRequests: 1,
      stopReason: 'tool_use',
      effort: 'medium',
      attributionSkill: 'prototype'
    })
    expect(usage[2].mcpServer).toBe('docs')
    expect(usage[2].toolUses).toEqual([{ toolUseId: 'toolu_2', toolName: 'Bash' }])
  })

  it('returns tool_use per block with hashed path only', () => {
    const tu = of(records, 'tool_use')
    expect(tu.map((t) => t.toolUseId)).toEqual(['toolu_1', 'toolu_2'])
    expect(tu[0].filePathHash).toBe(hashPath('/home/test/project/secret_file.ts'))
    expect(tu[0].filePathHash).toMatch(/^[0-9a-f]{16}$/)
    expect(tu[0].messageId).toBe('msg_A')
    expect(tu[1].filePathHash).toBeNull()
  })

  it('reads tool_result is_error and interrupted (null when absent)', () => {
    const tr = of(records, 'tool_result')
    expect(tr[0]).toMatchObject({ toolUseId: 'toolu_1', isError: true, interrupted: false })
    expect(tr[2]).toMatchObject({ toolUseId: 'toolu_3', isError: null, interrupted: null })
  })

  it('maps permissions; only user_reject is a human rejection', () => {
    const p = of(records, 'permission')
    expect(p.map((x) => [x.decision, x.source, x.humanRejected])).toEqual([
      ['accept', 'config', false],
      ['reject', 'user_reject', true],
      ['reject', 'config', false]
    ])
    expect(p[1].toolUseId).toBe('toolu_2')
  })

  it('emits human_prompt only for human string non-meta content, with length', () => {
    const hp = of(records, 'human_prompt')
    expect(hp).toEqual([
      {
        kind: 'human_prompt',
        sessionId: 'sess-0001',
        uuid: 'u1',
        timestamp: '2026-10-01T10:00:00.000Z',
        promptLengthChars: 'SECRET_PROMPT_TEXT hello'.length,
        gitBranch: 'main'
      }
    ])
  })

  it('exposes turn_duration timestamp and parentUuid (an assistant record)', () => {
    expect(of(records, 'turn_duration')).toMatchObject([
      { durationMs: 4000, messageCount: 6, parentUuid: 'a3', timestamp: '2026-10-01T10:00:05.000Z' }
    ])
  })

  it('reads only duration, lines and start time from cost-state, never cost', () => {
    const c = of(records, 'cost_state')
    expect(c).toHaveLength(2)
    expect(c[1]).toMatchObject({ linesAdded: 7, apiDurationMs: 5000 })
    expect(Object.keys(c[0]).sort()).toEqual(
      ['apiDurationMs', 'kind', 'linesAdded', 'linesRemoved', 'sessionId', 'startTime'].sort()
    )
    expect(JSON.stringify(c)).not.toContain('inputTokens')
    const missing = parseLine('{"type":"cost-state","sessionId":"sess-0001"}', sessionCtx)
    expect(missing.kind === 'parsed' && missing.records[0]).toMatchObject({
      apiDurationMs: null,
      linesAdded: null,
      linesRemoved: null
    })
  })

  it('exposes session meta incl. title and version', () => {
    const m = of(records, 'session_meta')
    expect(m.find((x) => x.title)?.title).toBe('Invented session title')
    expect(m[0]).toMatchObject({
      cwd: '/home/test/project',
      gitBranch: 'main',
      entrypoint: 'cli',
      version: '2.1.308'
    })
  })

  it('skips unknown and ignored types with reasons', () => {
    const reasons = results.flatMap((r) => (r.kind === 'skipped' ? [r.reason] : []))
    expect(reasons).toContain('unknown_type:brand-new-thing')
    expect(reasons).toContain('ignored:api-request-blob')
    expect(reasons).toContain('ignored:attachment')
  })

  it('returns error for corrupt lines and never throws', () => {
    expect(parseLine('{not json', sessionCtx)).toEqual({ kind: 'error', reason: 'invalid_json' })
    expect(parseLine('42', sessionCtx).kind).toBe('error')
    expect(parseLine('{"x":1}', sessionCtx).kind).toBe('error')
    expect(parseLine('{"type":"assistant","message":5}', sessionCtx).kind).toBe('parsed')
  })

  it('falls back to session_id, then to ctx session id', () => {
    const a = parseLine('{"type":"ai-title","session_id":"snake","aiTitle":"t"}', sessionCtx)
    expect(a.kind === 'parsed' && a.sessionId).toBe('snake')
    expect(a.kind === 'parsed' && a.sessionMismatch).toBe(true)
    const b = parseLine('{"type":"ai-title","aiTitle":"t"}', sessionCtx)
    expect(b.kind === 'parsed' && b.sessionId).toBe('sess-0001')
    expect(b.kind === 'parsed' && b.sessionMismatch).toBe(false)
  })

  it('reports whether a version is the tested one without stopping the parse', () => {
    expect(isTestedVersion('2.1.308')).toBe(true)
    expect(isTestedVersion('2.1.0')).toBe(true)
    expect(isTestedVersion('2.2.0')).toBe(false)
    expect(isTestedVersion('3.0.1')).toBe(false)
    expect(isTestedVersion(null)).toBe(false)
    const r = parseLine(
      '{"type":"ai-title","sessionId":"sess-0001","version":"9.9.9","aiTitle":"t"}',
      sessionCtx
    )
    expect(r.kind).toBe('parsed')
    expect(r.kind === 'parsed' && r.version).toBe('9.9.9')
    expect(r.kind === 'parsed' && isTestedVersion(r.version)).toBe(false)
  })

  it('treats only unknown record types and parser crashes as format drift', () => {
    expect(isDriftReason('unknown_type:brand-new-thing')).toBe(true)
    expect(isDriftReason('parser_exception:Error')).toBe(true)
    expect(isDriftReason('ignored:attachment')).toBe(false)
    expect(isDriftReason('ignored_system:foo')).toBe(false)
    expect(isDriftReason('invalid_json')).toBe(false)
    expect(isDriftReason('empty:user')).toBe(false)
    const r = parseLine('{"type":"brand-new-thing","sessionId":"sess-0001"}', sessionCtx)
    expect(r.kind === 'skipped' && isDriftReason(r.reason)).toBe(true)
  })

  it('parses subagent files with agent id and no human prompts', () => {
    const { records: sub } = all(fx('sample-subagent-2.1.308.jsonl'), subCtx)
    expect(of(sub, 'api_usage')[0]).toMatchObject({
      agentId: 'agent-xyz',
      model: 'claude-haiku-5-5'
    })
    expect(of(sub, 'human_prompt')).toHaveLength(0)
  })

  describe('session summary fields', () => {
    const line = (o: Record<string, unknown>): ParsedRecord[] => {
      const r = parseLine(
        JSON.stringify({ sessionId: 's', timestamp: '2026-10-01T10:00:00.000Z', ...o }),
        sessionCtx
      )
      return r.kind === 'parsed' ? r.records : []
    }

    it('reads the Skill tool name only, never its arguments, and only for Skill', () => {
      const recs = line({
        type: 'assistant',
        message: {
          id: 'm',
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'Skill',
              input: { skill: 'testing', args: 'SECRET_ARGS' }
            },
            { type: 'tool_use', id: 't2', name: 'Other', input: { skill: 'SECRET_SKILL' } },
            { type: 'tool_use', id: 't3', name: 'Skill', input: {} }
          ]
        }
      })
      expect(of(recs, 'tool_use').map((t) => t.skillName)).toEqual(['testing', null, null])
      expect(JSON.stringify(recs)).not.toMatch(/SECRET_/)
    })

    it('reads the git branch of a prompt, or null', () => {
      const prompt = {
        type: 'user',
        uuid: 'u',
        origin: { kind: 'human' },
        message: { content: 'x' }
      }
      expect(of(line({ ...prompt, gitBranch: 'feat' }), 'human_prompt')[0].gitBranch).toBe('feat')
      expect(of(line(prompt), 'human_prompt')[0].gitBranch).toBeNull()
    })

    it('reads a compact_boundary as numbers, never its content', () => {
      const recs = line({
        type: 'system',
        subtype: 'compact_boundary',
        uuid: 'c1',
        content: 'SECRET_SUMMARY',
        compactMetadata: { trigger: 'auto', preTokens: 229464, postTokens: 29203 }
      })
      expect(of(recs, 'compaction')).toEqual([
        {
          kind: 'compaction',
          sessionId: 's',
          uuid: 'c1',
          agentId: null,
          timestamp: '2026-10-01T10:00:00.000Z',
          trigger: 'auto',
          preTokens: 229464,
          postTokens: 29203
        }
      ])
      expect(JSON.stringify(recs)).not.toMatch(/SECRET_/)
    })

    it('keeps missing compaction figures null and ignores a microcompact', () => {
      const bare = line({ type: 'system', subtype: 'compact_boundary', uuid: 'c1' })
      expect(of(bare, 'compaction')[0]).toMatchObject({
        trigger: null,
        preTokens: null,
        postTokens: null
      })
      expect(line({ type: 'system', subtype: 'microcompact_boundary', uuid: 'c2' })).toEqual([])
      expect(line({ type: 'system', subtype: 'compact_boundary' })).toEqual([])
    })

    it('reads type and tool call from agent meta, never the description', () => {
      expect(
        parseAgentMeta('{"agentType":"Explore","toolUseId":"t1","description":"SECRET"}')
      ).toEqual({ agentType: 'Explore', toolUseId: 't1' })
      expect(parseAgentMeta('{}')).toEqual({ agentType: null, toolUseId: null })
      expect(parseAgentMeta('[]')).toBeNull()
      expect(parseAgentMeta('{bad')).toBeNull()
    })
  })

  it('never leaks content: no sentinel or raw path in any output', () => {
    const out = JSON.stringify([
      ...all(fx('sample-session-2.1.308.jsonl'), sessionCtx).results,
      ...all(fx('sample-subagent-2.1.308.jsonl'), subCtx).results
    ])
    expect(out).not.toMatch(/SECRET_/)
    expect(out).not.toContain('secret_file.ts')
    expect(out).not.toContain('/home/test/project/')
  })

  it('skips <synthetic> assistant records: local placeholders, not API responses', () => {
    const r = parseLine(
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-10-01T10:00:00.000Z',
        sessionId: 'sess-0001',
        version: '2.1.308',
        message: {
          id: 'msg_S',
          model: '<synthetic>',
          content: [],
          usage: { input_tokens: 0, output_tokens: 0 }
        }
      }),
      sessionCtx
    )
    // Session meta (activity time) is still read; no priced unit is produced.
    if (r.kind !== 'parsed') throw new Error('not parsed')
    expect(r.records.map((x) => x.kind)).toEqual(['session_meta'])
  })

  it('reads requestId, speed, service_tier and inference_geo, or null when absent', () => {
    const line = (usage: object, extra: object = {}): string =>
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-10-01T10:00:00.000Z',
        sessionId: 'sess-0001',
        version: '2.1.308',
        ...extra,
        message: { id: 'msg_X', model: 'claude-sonnet-5-5', content: [], usage }
      })
    const usageOf = (l: string): ApiUsageRecord => {
      const r = parseLine(l, sessionCtx)
      if (r.kind !== 'parsed') throw new Error('not parsed')
      return of(r.records, 'api_usage')[0]
    }
    expect(
      usageOf(
        line(
          { speed: 'fast', service_tier: 'standard', inference_geo: 'us' },
          { requestId: 'req_1' }
        )
      )
    ).toMatchObject({
      requestId: 'req_1',
      speed: 'fast',
      serviceTier: 'standard',
      inferenceGeo: 'us'
    })
    expect(usageOf(line({}))).toMatchObject({
      requestId: null,
      speed: null,
      serviceTier: null,
      inferenceGeo: null
    })
  })
})
