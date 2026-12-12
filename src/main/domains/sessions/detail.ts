// Read-only session detail: the user's labels, the names they can pick from, and the Overview summary.
// Pure: takes a better-sqlite3 connection. Stored figures only; no message text is read.
// NULL means "not available" with a reason, never 0.
import type Database from 'better-sqlite3'
import type { Figure, LabelOption, SessionDetail, SessionModelRow } from '@shared/ipc-contract'
import { projectName } from '@main/domains/projects/name'
import { costReason } from '@main/domains/dashboard/range'
import { turnDurationTotals } from '@main/store/repositories/activity'
import { subagentMessageCount } from '@main/store/repositories/api-messages'
import {
  nameOptionRows,
  sessionTagNames,
  sessionTaskTypeNames
} from '@main/store/repositories/labels'
import type { NameTable } from '@main/store/repositories/labels'
import { sessionModelRollup } from '@main/store/repositories/rollups'
import { sessionDetailRow } from '@main/store/repositories/sessions'
import { durationOf } from './queries'
import { loadSessionFacts } from './calls'
import { sessionExtras } from './summary'

const measured = (value: number | null, reason: string): Figure<number> =>
  value === null ? { value, label: 'measured', reason } : { value, label: 'measured' }

/** Every name with the number of sessions using it, most used first. */
export const nameOptions = (db: Database.Database, table: NameTable): LabelOption[] =>
  nameOptionRows(db, table)

function models(db: Database.Database, sessionId: string, total: number | null): SessionModelRow[] {
  const rows = sessionModelRollup(db, sessionId)
  return rows.map((r) => {
    const parts = [r.tin, r.tout, r.tcr, r.tcc]
    const tokens = parts.some((p) => p === null)
      ? null
      : parts.reduce<number>((a, b) => a + (b ?? 0), 0)
    const reason = costReason(r)
    return {
      model: r.model_key,
      tokens: measured(tokens, 'incomplete'),
      cost: reason
        ? { value: null, label: 'estimated', reason }
        : { value: r.cost, label: 'estimated' },
      costShare: r.cost !== null && total !== null && total > 0 ? r.cost / total : null
    }
  })
}

/** The detail for one session, or null when it does not exist. */
export function getSessionDetail(db: Database.Database, sessionId: string): SessionDetail | null {
  const r = sessionDetailRow(db, sessionId)
  if (!r) return null
  const computed = r.has_metrics === 1
  const notComputed = computed ? null : 'not_computed'

  const tokenFigure = (v: number | null): Figure<number> => measured(v, notComputed ?? 'incomplete')
  const total =
    r.tin === null || r.tout === null || r.tcr === null || r.tcc === null
      ? null
      : r.tin + r.tout + r.tcr + r.tcc

  const subagentMessages = subagentMessageCount(db, sessionId)

  const turns = turnDurationTotals(db, sessionId)
  const activeMs =
    turns.n === 0
      ? measured(null, 'no_turns')
      : turns.known < turns.n
        ? measured(null, 'missing_durations')
        : measured(turns.ms, 'missing_durations')

  const facts = loadSessionFacts(db, sessionId)
  const defaultProject = projectName(r.cwd)
  const { mainCost, ...extras } = sessionExtras(db, sessionId, r.git_branch, r.cost, facts)
  return {
    sessionId: r.session_id,
    importedTitle: r.title,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    cwd: r.cwd,
    gitBranch: extras.branches[0]?.name ?? null,
    claudeVersion: r.claude_version,
    entrypoint: r.entrypoint,
    labels: {
      title: r.title_override,
      project: r.project ?? defaultProject,
      task: r.task,
      taskTypes: sessionTaskTypeNames(db, sessionId),
      tags: sessionTagNames(db, sessionId),
      rating: r.rating,
      note: r.rating_note
    },
    defaultProject,
    labelsUpdatedAt: r.updated_at,
    options: {
      projects: nameOptions(db, 'projects'),
      tasks: nameOptions(db, 'tasks'),
      tags: nameOptions(db, 'tags'),
      taskTypes: nameOptions(db, 'task_types')
    },
    summary: {
      cost: {
        value: r.cost,
        label: 'estimated',
        uncostedMessages: r.uncosted ?? 0,
        ...(r.cost === null
          ? { reason: notComputed ?? r.cost_reason ?? 'pricing_unavailable' }
          : {}),
        main: mainCost,
        // No subagent responses is a real zero; responses with no priced cost are not.
        subagent:
          subagentMessages === 0
            ? { value: 0, label: 'estimated' }
            : r.sub_cost === null
              ? { value: null, label: 'estimated', reason: notComputed ?? 'unpriced' }
              : { value: r.sub_cost, label: 'estimated' }
      },
      tokens: {
        input: tokenFigure(r.tin),
        output: tokenFigure(r.tout),
        cacheRead: tokenFigure(r.tcr),
        cacheWrite: tokenFigure(r.tcc),
        total: tokenFigure(total)
      },
      durationMs: durationOf(r.started_at, r.ended_at),
      activeMs,
      turns: measured(turns.n, 'no_turns'),
      toolCalls: measured(facts.tools.length, 'no_tool_calls'),
      erroredToolCalls: measured(r.errs, notComputed ?? r.errs_reason ?? 'no_error_data'),
      linesAdded: measured(r.lines_added, 'not_recorded'),
      linesRemoved: measured(r.lines_removed, 'not_recorded'),
      apiMs: measured(r.api_ms, 'no_api_time'),
      models: models(db, sessionId, r.cost),
      ...extras
    }
  }
}
