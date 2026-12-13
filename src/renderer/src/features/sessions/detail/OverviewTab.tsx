import type { SessionDetail, SpentOnErrors } from '@shared/ipc-contract'
import { BarList } from '@renderer/components/ui/BarList'
import { Button } from '@renderer/components/ui/Button'
import { CertaintyMark } from '@renderer/components/domain/CertaintyMark'
import { KpiCard, KpiGrid } from '@renderer/components/domain/KpiCard'
import { Panel } from '@renderer/components/ui/Panel'
import { ProgressBar } from '@renderer/components/ui/ProgressBar'
import { StackedBar } from '@renderer/components/ui/StackedBar'
import { TokenTile } from '@renderer/components/domain/TokenTile'
import { SeriesSwatch, type Series } from '@renderer/components/ui/SeriesSwatch'
import {
  NOT_AVAILABLE,
  formatCount,
  formatDateTime,
  formatDuration,
  formatPercent,
  formatTokens,
  formatUsd,
  reasonText
} from '@renderer/lib/format'
import { CostTable } from './CostTable'
import type { CallFilters } from '../useSessionsState'
import { SubagentsPanel } from './SubagentsPanel'
import { COST_RULE, Empty, Row, TOKEN_RULE, Value, plural } from './values'

const TOKEN_KINDS = [
  { key: 'input', label: 'Input', series: 1 },
  { key: 'output', label: 'Output', series: 2 },
  { key: 'cacheRead', label: 'Cache reads', series: 3 },
  { key: 'cacheWrite', label: 'Cache writes', series: 4 }
] as const satisfies readonly {
  key: keyof SessionDetail['summary']['tokens']
  label: string
  series: Series
}[]

/** Spent on errors (D24): the responses that made an errored call, as a slice of the session cost. */
function SpentOnErrorsPanel({
  e,
  onShowCalls
}: {
  e: SpentOnErrors
  onShowCalls: () => void
}): React.JSX.Element {
  return (
    <Panel title="Spent on errors" aside={<CertaintyMark label="estimated" rule={COST_RULE} />}>
      {e.responses === 0 ? (
        <Empty>No errored calls in this session.</Empty>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-kpi font-bold tabular-nums">
            <Value f={e.cost} show={(n) => `≈ ${formatUsd(n)}`} />
          </p>
          <ProgressBar label="Share of the session cost spent on errors" value={e.share} />
          <p className="m-0 text-sm text-ink-muted">
            {e.share !== null ? `${formatPercent(e.share)} of the session cost · ` : ''}
            {plural(e.responses, 'response', 'responses')} made an errored call
            {e.unpriced > 0 ? ` · ${e.unpriced} unpriced left out` : ''}
          </p>
          <p className="m-0 text-sm text-ink-muted">
            Cost of the responses that made an errored call, each counted once. It is part of the
            session cost, not extra, and it does not mean the error caused the cost.
          </p>
          <ul className="m-0 list-none p-0 text-sm">
            {e.turns.map((t) => (
              <li key={t.turnId ?? 'start'} className="border-b border-rule py-1.5 last:border-b-0">
                {t.turnNumber !== null ? `Turn #${t.turnNumber}` : 'Session start'} ·{' '}
                {t.tools.join(', ')} · <Value f={t.cost} show={(n) => `≈ ${formatUsd(n)}`} />
              </li>
            ))}
          </ul>
          <div>
            <Button onClick={onShowCalls}>See these calls</Button>
          </div>
        </div>
      )}
    </Panel>
  )
}

/** The Overview tab: stored figures only, each with its certainty (spec §7.1). */
export function OverviewTab({
  detail,
  onShowCalls
}: {
  detail: SessionDetail
  onShowCalls: (filters: Partial<Omit<CallFilters, 'tools'>>) => void
}): React.JSX.Element {
  const s = detail.summary
  const total = s.tokens.total.value
  const cacheShare =
    total !== null && total > 0 && s.tokens.cacheRead.value !== null
      ? s.tokens.cacheRead.value / total
      : null
  const segments = TOKEN_KINDS.flatMap((k) => {
    const v = s.tokens[k.key].value
    return v !== null && v > 0 ? [{ id: k.key, label: k.label, value: v, series: k.series }] : []
  })
  const costNotes = [
    s.cost.uncostedMessages > 0
      ? `${plural(s.cost.uncostedMessages, 'unpriced response', 'unpriced responses')} left out`
      : null
  ].filter((n): n is string => n !== null)
  const costParts = [
    { id: 'main', label: 'Main thread', f: s.cost.main, series: 1 },
    { id: 'subagents', label: 'Subagents', f: s.cost.subagent, series: 2 }
  ] as const

  return (
    <div className="flex flex-col gap-4">
      <KpiGrid>
        <KpiCard
          label="Estimated cost"
          value={s.cost.value}
          format="usd"
          certainty="estimated"
          rule={COST_RULE}
          unavailableReason={reasonText(s.cost.reason)}
          footnote={costNotes.join(' · ') || undefined}
        />
        <KpiCard
          label="Total tokens"
          value={total}
          format="tokens"
          certainty="measured"
          rule={TOKEN_RULE}
          unavailableReason={reasonText(s.tokens.total.reason)}
          footnote={cacheShare !== null ? `${formatPercent(cacheShare)} cache reads` : undefined}
        />
        <KpiCard
          label="Active time"
          value={s.activeMs.value}
          format="duration"
          certainty="measured"
          rule="The sum of turn durations: from each typed prompt to Claude’s last reply."
          unavailableReason={reasonText(s.activeMs.reason)}
          footnote={
            s.durationMs.value !== null
              ? `of ${formatDuration(s.durationMs.value)} elapsed`
              : undefined
          }
        />
        <KpiCard
          label="Errored tool calls"
          value={s.erroredToolCalls.value}
          unit={s.toolCalls.value !== null ? `of ${formatCount(s.toolCalls.value)}` : undefined}
          certainty="measured"
          rule="Tool results Claude Code marked as errors."
          unavailableReason={reasonText(s.erroredToolCalls.reason)}
          footnote={
            s.turns.value !== null
              ? plural(s.turns.value, 'typed prompt', 'typed prompts')
              : undefined
          }
        />
      </KpiGrid>

      <Panel title="Tokens by type" aside={<CertaintyMark label="measured" rule={TOKEN_RULE} />}>
        <div className="flex flex-col gap-3">
          {segments.length > 0 ? <StackedBar label="Tokens by type" segments={segments} /> : null}
          <div className="grid grid-cols-4 gap-3 max-narrow:grid-cols-2">
            {TOKEN_KINDS.map((k) => (
              <TokenTile
                key={k.key}
                series={k.series}
                label={k.label}
                value={s.tokens[k.key].value}
                format="tokens"
                certainty="measured"
                unavailableReason={reasonText(s.tokens[k.key].reason)}
              />
            ))}
          </div>
          <p className="m-0 text-sm text-ink-muted">
            Thinking tokens: <Value f={s.thinkingTokens} show={(n) => formatTokens(n, true)} />
            {s.thinkingTokens.value !== null ? ', part of output' : null}{' '}
            <CertaintyMark label="measured" />
          </p>
        </div>
      </Panel>

      <Panel
        title="Main thread and subagents"
        aside={<CertaintyMark label="estimated" rule={COST_RULE} />}
      >
        <div className="flex flex-col gap-3">
          {costParts.every((c) => c.f.value !== null) && (s.cost.value ?? 0) > 0 ? (
            <StackedBar
              label="Estimated cost by thread"
              segments={costParts.map((c) => ({
                id: c.id,
                label: c.label,
                value: c.f.value ?? 0,
                series: c.series
              }))}
            />
          ) : null}
          <dl className="m-0 flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {costParts.map((c) => (
              <div key={c.id} className="flex items-baseline gap-2">
                <dt>
                  <SeriesSwatch series={c.series}>{c.label}</SeriesSwatch>
                </dt>
                <dd className="m-0 font-semibold tabular-nums">
                  <Value f={c.f} show={(n) => `≈ ${formatUsd(n)}`} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </Panel>

      <Panel title="Skills" aside={<CertaintyMark label="estimated" rule={COST_RULE} />}>
        {s.skills.length > 0 ? (
          <>
            <p className="mt-0 mb-2 text-sm text-ink-muted">
              Responses Claude Code attributed to each skill, including the subagents it started.
              Calls and tokens are measured; cost is an estimate.
            </p>
            <CostTable
              caption="Tokens and estimated cost by skill"
              header="Skill"
              s={s}
              rows={s.skills.map((r) => ({
                ...r,
                id: r.skill ?? 'no-skill:',
                name: r.skill ?? 'No skill',
                calls: r.skill === null ? null : r.calls,
                rest: r.skill === null
              }))}
            />
          </>
        ) : (
          <Empty>No skills in this session.</Empty>
        )}
      </Panel>

      <Panel title="Models" aside={<CertaintyMark label="estimated" rule={COST_RULE} />}>
        <p className="mt-0 mb-2 text-sm text-ink-muted">
          Tokens are measured; cost is an estimate at API list prices.
        </p>
        {s.models.length > 0 ? (
          <CostTable
            caption="Tokens and estimated cost by model"
            header="Model"
            s={s}
            rows={s.models.map((m) => ({ ...m, id: m.model, name: m.model }))}
          />
        ) : (
          <p className="m-0 text-sm text-ink-muted">
            {NOT_AVAILABLE}. No responses were recorded for this session.
          </p>
        )}
      </Panel>

      <SubagentsPanel detail={detail} />

      <Panel
        title="Tools"
        aside={
          <CertaintyMark
            label="estimated"
            rule="Counts measured, cost estimated. Cost is not a bill."
          />
        }
      >
        {s.tools.length > 0 ? (
          <>
            <p className="mt-0 mb-2 text-sm text-ink-muted">
              Each response is in one row: calls to one tool, calls to several tools, or no call (a
              text reply). Cost rows add up to the session cost, subagents included. Calls and
              errors count every call to the tool; cost counts only the responses that called that
              tool alone. Counts are measured; cost is an estimate.
            </p>
            <CostTable
              caption="Calls, errors, tokens and estimated cost by tool"
              header="Tool"
              s={s}
              noResponsesText="Only in responses with several tools"
              totals={{ calls: s.toolCalls, errors: s.erroredToolCalls }}
              rows={s.tools.map((t) => ({
                ...t,
                id: t.kind === 'tool' ? `tool:${t.name}` : t.kind,
                name:
                  t.kind === 'several'
                    ? 'Several tools'
                    : t.kind === 'none'
                      ? 'No tool call'
                      : t.name,
                rest: t.kind !== 'tool'
              }))}
            />
            {s.cost.uncostedMessages > 0 ? (
              <p className="mt-2 mb-0 text-sm text-ink-muted">
                {plural(s.cost.uncostedMessages, 'unpriced response', 'unpriced responses')} left
                out of cost, so the cost column adds up to the priced session cost.
              </p>
            ) : null}
          </>
        ) : (
          <Empty>No responses in this session.</Empty>
        )}
      </Panel>

      <div className="grid grid-cols-2 gap-4 max-[1100px]:grid-cols-1">
        <SpentOnErrorsPanel e={s.spentOnErrors} onShowCalls={() => onShowCalls({ errors: true })} />
        <Panel
          title="MCP servers"
          aside={<CertaintyMark label="measured" rule="Servers named in tool calls." />}
        >
          {s.mcpServers.length > 0 ? (
            <BarList
              label="Tool calls by MCP server"
              items={s.mcpServers.map((m) => ({
                id: m.server,
                label: m.server,
                value: m.calls,
                valueText:
                  m.errored.value !== null && m.errored.value > 0
                    ? `${formatCount(m.calls)} (${formatCount(m.errored.value)} errored)`
                    : formatCount(m.calls)
              }))}
            />
          ) : (
            <Empty>No MCP servers in this session.</Empty>
          )}
        </Panel>
        <Panel title="Code and turns">
          <table className="w-full border-collapse">
            <tbody>
              <Row label="Lines">
                {s.linesAdded.value !== null && s.linesRemoved.value !== null ? (
                  <span className="tabular-nums">
                    <span className="text-ok">+{formatCount(s.linesAdded.value)}</span> /{' '}
                    <span className="text-bad">−{formatCount(s.linesRemoved.value)}</span>
                    <span className="sr-only">
                      {' '}
                      ({formatCount(s.linesAdded.value)} added, {formatCount(s.linesRemoved.value)}{' '}
                      removed)
                    </span>
                  </span>
                ) : (
                  <Value f={s.linesAdded} show={formatCount} />
                )}{' '}
                <CertaintyMark label="measured" rule="Claude Code’s own totals for the session." />
              </Row>
              <Row label="Files touched">
                {plural(s.filesTouched, 'file', 'files')}{' '}
                <CertaintyMark
                  label="measured"
                  rule="Different files named in tool calls, read or changed. Only fingerprints of the paths are stored."
                />
              </Row>
              <Row label="Rejected calls">
                <Value f={s.rejectedToolCalls} show={formatCount} />{' '}
                <CertaintyMark label="measured" rule="Tool calls you rejected when asked." />
              </Row>
              <Row label="Turns">
                <Value f={s.turns} show={(n) => plural(n, 'typed prompt', 'typed prompts')} />{' '}
                <CertaintyMark label="measured" />
              </Row>
              <Row label="Duration">
                <Value f={s.durationMs} show={formatDuration} />{' '}
                <CertaintyMark label="measured" rule="First to last activity." />
              </Row>
              <Row label="API time">
                <Value f={s.apiMs} show={formatDuration} />{' '}
                <CertaintyMark
                  label="measured"
                  rule="Claude Code’s own total of time spent in requests."
                />
              </Row>
            </tbody>
          </table>
        </Panel>
        <Panel
          title="Compactions"
          aside={<CertaintyMark label="measured" rule="Compactions recorded in the history." />}
        >
          {s.compactions.length > 0 ? (
            <>
              <p className="mt-0 mb-2 text-sm text-ink-muted">
                {plural(s.compactions.length, 'compaction', 'compactions')}
              </p>
              <ul className="m-0 list-none p-0 text-sm">
                {s.compactions.map((c, i) => (
                  <li key={i} className="border-b border-rule py-2 last:border-b-0">
                    {formatDateTime(c.occurredAt)}
                    {c.trigger ? ` · ${c.trigger}` : null}
                    <span className="block text-ink-muted">
                      {c.tokensBefore !== null && c.tokensAfter !== null
                        ? `${formatTokens(c.tokensBefore, true)} to ${formatTokens(c.tokensAfter, true)} tokens`
                        : `${NOT_AVAILABLE} (token counts not recorded)`}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Empty>No compactions in this session.</Empty>
          )}
        </Panel>
      </div>

      <Panel title="Session details">
        <table className="w-full border-collapse">
          <tbody>
            <Row label="Started">
              {detail.startedAt ? formatDateTime(detail.startedAt) : 'Not recorded'}
            </Row>
            <Row label="Last activity">
              {detail.endedAt ? formatDateTime(detail.endedAt) : 'Not recorded'}
            </Row>
            <Row label="Folder">
              {detail.cwd ? <code>{detail.cwd}</code> : 'Not recorded'}{' '}
              <span className="text-xs text-ink-muted">gives the default project</span>
            </Row>
            <Row label="Branches">
              {s.branches.length > 0 ? (
                <ul className="m-0 list-none p-0">
                  {s.branches.map((b) => (
                    <li key={b.name}>
                      <code>{b.name}</code>{' '}
                      <span className="text-xs text-ink-muted">
                        {b.turns > 0 ? plural(b.turns, 'turn', 'turns') : 'no turn started on it'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                'Not recorded'
              )}
            </Row>
            <Row label="Effort">
              {s.efforts.length > 0
                ? s.efforts
                    .map((e) => `${e.effort} (${plural(e.responses, 'response', 'responses')})`)
                    .join(' · ')
                : 'Not recorded'}
            </Row>
            <Row label="Claude Code">
              {detail.claudeVersion ? `Version ${detail.claudeVersion}` : 'Version not recorded'}
              {detail.entrypoint ? ` · ${detail.entrypoint}` : null}
            </Row>
            <Row label="Session ID">
              <code>{detail.sessionId}</code>
            </Row>
          </tbody>
        </table>
      </Panel>
    </div>
  )
}
