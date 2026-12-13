// Perf sanity for the Projects detail (plan §4 risk: skill attribution on read across many sessions).
// One project of 2 000 sessions over 90 days, 40 responses and 15 tool calls each (80 000 responses,
// 30 000 calls), 3 models, skills and subagent runs. Budgets: All history under 1 s, 30 days under 200 ms.
// If over, profile the per-session attribution before relaxing a budget.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { recomputeSessionMetrics } from '../../src/main/domains/analysis/session-metrics-job'
import { recomputeUsageRollup } from '../../src/main/domains/analysis/usage-rollup-job'
import { projectDetail } from '../../src/main/domains/projects/detail'
import { openStore } from '../../src/main/store/connection'

const NOW = new Date('2026-10-31T20:00:00.000Z')
const SESSIONS = 2_000
const RESPONSES = 40
const CALLS = 15
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
const SKILLS = ['review', 'deploy', 'lint', 'test', 'docs', 'plan']

it('builds a 2 000-session project detail within budget', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cognivo-pdperf-'))
  try {
    const db = openStore(join(dir, 'perf.db'))
    const project = Number(
      db.prepare("INSERT INTO projects (name) VALUES ('Big')").run().lastInsertRowid
    )
    const insSession = db.prepare(
      `INSERT INTO sessions (session_id, cwd, started_at, measured_api_duration_ms, measured_lines_added,
         measured_lines_removed, source_path) VALUES (?, '/w/big', ?, 600000, 40, 10, 'p')`
    )
    const insLabel = db.prepare('INSERT INTO session_labels (session_id, project_id) VALUES (?, ?)')
    const insMsg = db.prepare(
      `INSERT INTO api_messages (message_id, session_id, agent_id, model, occurred_at, skill, input_tokens,
         output_tokens, cache_read_tokens, cache_creation_tokens, cost_status, derived_cost_micro_usd)
       VALUES (?, ?, ?, ?, ?, ?, 100, 50, 400, 50, 'priced', 1234)`
    )
    const insCall = db.prepare(
      `INSERT INTO tool_events (tool_use_id, message_id, session_id, tool_name, is_error, occurred_at, skill_name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    const insRun = db.prepare(
      "INSERT INTO subagent_runs (agent_id, session_id, agent_type, tool_use_id) VALUES (?, ?, 'Explore', ?)"
    )
    db.transaction(() => {
      for (let s = 0; s < SESSIONS; s++) {
        const id = `s${s}`
        const start = NOW.getTime() - ((s * 90) / SESSIONS) * 86_400_000 - 3_600_000
        insSession.run(id, new Date(start).toISOString())
        insLabel.run(id, project)
        const skill = SKILLS[s % SKILLS.length]!
        const agent = `${id}_ag`
        insRun.run(agent, id, `${id}_c0`)
        for (let r = 0; r < RESPONSES; r++) {
          const at = new Date(start + r * 60_000).toISOString()
          const sub = r >= RESPONSES / 2
          insMsg.run(
            `${id}_m${r}`,
            id,
            sub ? agent : null,
            MODELS[r % 3]!,
            at,
            r === 0 ? skill : null
          )
          if (r < CALLS)
            insCall.run(
              `${id}_c${r}`,
              `${id}_m${r}`,
              id,
              r === 0 ? 'Agent' : r === 1 ? 'Skill' : 'Read',
              r % 7 === 0 ? 1 : 0,
              at,
              r === 1 ? `plugin:${skill}` : null
            )
        }
      }
    })()
    recomputeUsageRollup(db, { now: NOW.toISOString() })
    recomputeSessionMetrics(db, { now: NOW.toISOString() })

    const timed = (range: 'all' | '30d'): number => {
      const t = performance.now()
      const d = projectDetail(db, { range }, 'Big', { now: () => NOW, timeZone: 'UTC' })
      const ms = performance.now() - t
      expect(d?.headline?.sessions).toBeGreaterThan(0)
      expect(d?.skills.length).toBeGreaterThan(0)
      return ms
    }
    timed('30d') // warm the statement cache
    const all = timed('all')
    const month = timed('30d')
    console.log(
      `PERF project detail: All history ${all.toFixed(0)} ms, 30 days ${month.toFixed(0)} ms`
    )
    db.close()
    expect(all).toBeLessThan(1000)
    expect(month).toBeLessThan(200)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 120_000)
