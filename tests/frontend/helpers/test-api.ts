import { vi } from 'vitest'
import type {
  CallPage,
  CallRow,
  ConsentState,
  LabelSummary,
  LeaveKind,
  ProjectCost,
  ProjectDetail,
  ProjectListPage,
  ProjectRow,
  ProjectSessionRow,
  SessionCard,
  SessionDetail,
  SessionListPage,
  SourceInfo,
  TurnFigures,
  TranscriptEntry,
  TurnSummary,
  TranscriptTurnsResult
} from '@shared/ipc-contract'
import { fullDashboard } from '@renderer/features/dashboard/test-data'

export const consentState = (
  status: ConsentState['status'],
  extra: Partial<ConsentState> = {}
): ConsentState => ({
  status,
  grantedAt: status === 'granted' || status === 'revoked' ? '2026-01-02T10:00:00.000Z' : null,
  policyVersion: 1,
  currentPolicyVersion: 1,
  ...extra
})

export const sourceInfo = (extra: Partial<SourceInfo> = {}): SourceInfo => ({
  id: 's1',
  path: '/Users/me/.claude',
  status: 'found',
  sessionFiles: 202,
  lastSyncedAt: null,
  ...extra
})

export const sessionCard = (extra: Partial<SessionCard> = {}): SessionCard => ({
  sessionId: 's1',
  title: 'Fix login redirect',
  startedAt: '2026-10-10T14:05:00.000Z',
  durationMs: { value: 72 * 60_000, label: 'measured' },
  project: 'payments-api',
  cost: { value: 6_200_000, label: 'estimated', uncostedMessages: 0 },
  totalTokens: { value: 2_630_000, label: 'measured' },
  erroredToolCalls: { value: 2, label: 'measured' },
  skills: ['debugging', 'testing'],
  gitBranch: 'fix/login-redirect',
  rating: null,
  task: null,
  taskTypes: [],
  tags: [],
  ...extra
})

export const sessionPage = (extra: Partial<SessionListPage> = {}): SessionListPage => {
  const items = extra.items ?? [sessionCard()]
  return {
    items,
    total: items.length,
    page: 1,
    pageCount: 1,
    pageSize: 10,
    options: {
      projects: ['payments-api', 'web'],
      models: ['claude-opus-5-5', 'claude-sonnet-5-5'],
      tasks: ['JIRA-123'],
      tags: ['auth', 'bugfix'],
      taskTypes: ['Bug fix', 'Research']
    },
    ...extra
  }
}

/** A project with usage in the range: complete cost, +23% on the previous period, 3 of 5 rated. */
export const projectRow = (extra: Partial<ProjectRow> = {}): ProjectRow => ({
  name: 'payments-api',
  kind: 'normal',
  cost: { microUsd: 12_340_000, label: 'estimated', unpricedCount: 0, incompleteCount: 0 },
  change: { value: 0.23, previousMicroUsd: 10_030_000 },
  tokens: 2_600_000,
  sessions: 5,
  activeDays: 3,
  lastActivity: '2026-10-30T15:00:00.000Z',
  rating: { avg: 4.2, rated: 3, of: 5 },
  ...extra
})

/** A project with no usage in the range: every figure null; last activity whatever the range. */
export const idleProjectRow = (extra: Partial<ProjectRow> = {}): ProjectRow =>
  projectRow({
    cost: null,
    change: null,
    tokens: null,
    sessions: null,
    activeDays: null,
    rating: null,
    lastActivity: null,
    ...extra
  })

export const projectPage = (extra: Partial<ProjectListPage> = {}): ProjectListPage => ({
  range: fullDashboard().range,
  hasSessions: true,
  rows: [projectRow()],
  ...extra
})

const cost = (microUsd: number | null, extra: Partial<ProjectCost> = {}): ProjectCost => ({
  microUsd,
  label: 'estimated',
  unpricedCount: 0,
  incompleteCount: 0,
  ...extra
})

export const projectSessionRow = (extra: Partial<ProjectSessionRow> = {}): ProjectSessionRow => ({
  sessionId: 'ps-1',
  title: 'Fix the payment retry',
  startedAt: '2026-10-30T10:00:00.000Z',
  task: 'JIRA-1',
  taskTypes: ['Bug fix'],
  tags: ['urgent'],
  rating: 4,
  cost: cost(5_000_000),
  tokens: 1_000_000,
  tokensByKind: {
    input: 100_000,
    output: 200_000,
    cacheRead: 600_000,
    cacheWrite: 100_000,
    total: 1_000_000
  },
  ...extra
})

/** The detail of "payments-api" for 30 days (range from fullDashboard: UTC, Oct 1 to Oct 31). */
export const projectDetail = (extra: Partial<ProjectDetail> = {}): ProjectDetail => ({
  name: 'payments-api',
  kind: 'normal',
  range: fullDashboard().range,
  firstActivity: '2026-09-03T09:00:00.000Z',
  lastActivity: '2026-10-30T15:00:00.000Z',
  headline: {
    cost: cost(12_340_000),
    change: { value: 0.23, previousMicroUsd: 10_030_000 },
    tokens: {
      input: 1_200_000,
      output: 300_000,
      cacheRead: 900_000,
      cacheWrite: 200_000,
      total: 2_600_000
    },
    sessions: 5,
    activeDays: 3,
    avgCostPerSession: 2_468_000,
    rating: { avg: 4.2, rated: 3, of: 5 },
    errorRate: { value: 0.05, toolCalls: 40, errored: 2 },
    cacheHitRate: 0.391,
    costPerActiveHour: { microUsd: 6_000_000, sessions: 4 },
    costPer100Lines: { microUsd: 1_500_000, sessions: 3 }
  },
  costSeries: {
    models: ['claude-opus-4', 'claude-sonnet-4'],
    buckets: [
      {
        bucketStart: '2026-10-29T00:00:00.000Z',
        microUsd: 7_000_000,
        byModel: [6_000_000, 1_000_000]
      },
      { bucketStart: '2026-10-30T00:00:00.000Z', microUsd: null, byModel: [null, null] },
      {
        bucketStart: '2026-10-31T00:00:00.000Z',
        microUsd: 5_340_000,
        byModel: [4_000_000, 1_340_000]
      }
    ]
  },
  byModel: [
    {
      model: 'claude-opus-4',
      cost: cost(10_000_000),
      share: 0.81,
      tokens: {
        input: 900_000,
        output: 200_000,
        cacheRead: 600_000,
        cacheWrite: 100_000,
        total: 1_800_000
      },
      cacheHitRate: 0.375,
      microUsdPerMTokens: 5_555_556
    },
    {
      model: 'claude-sonnet-4',
      cost: cost(2_340_000),
      share: 0.19,
      tokens: {
        input: 300_000,
        output: 100_000,
        cacheRead: 300_000,
        cacheWrite: 100_000,
        total: 800_000
      },
      cacheHitRate: 0.429,
      microUsdPerMTokens: 2_925_000
    }
  ],
  byTask: [
    {
      name: 'JIRA-1',
      sessions: 3,
      cost: cost(9_000_000),
      tokens: 1_900_000,
      rating: { avg: 4, rated: 2, of: 3 }
    },
    {
      name: null,
      sessions: 2,
      cost: cost(3_340_000),
      tokens: 700_000,
      rating: { avg: null, rated: 0, of: 2 }
    }
  ],
  byTaskType: [
    {
      name: 'Bug fix',
      sessions: 4,
      cost: cost(10_000_000),
      tokens: 2_000_000,
      rating: { avg: 4.5, rated: 2, of: 4 }
    },
    {
      name: 'Feature',
      sessions: 2,
      cost: cost(5_000_000),
      tokens: 1_000_000,
      rating: { avg: null, rated: 0, of: 2 }
    },
    {
      name: null,
      sessions: 1,
      cost: cost(1_000_000),
      tokens: 200_000,
      rating: { avg: null, rated: 0, of: 1 }
    }
  ],
  byTag: [
    {
      name: 'urgent',
      sessions: 2,
      cost: cost(6_000_000),
      tokens: 1_200_000,
      rating: { avg: 4, rated: 1, of: 2 }
    },
    {
      name: null,
      sessions: 3,
      cost: cost(6_340_000),
      tokens: 1_400_000,
      rating: { avg: 4.5, rated: 2, of: 3 }
    }
  ],
  topSessions: [
    projectSessionRow(),
    projectSessionRow({ sessionId: 'ps-2', title: null, cost: cost(3_000_000) })
  ],
  skills: [
    { skill: 'testing', uses: 4, sessions: 2, cost: { value: 1_200_000, label: 'estimated' } },
    {
      skill: 'frontend-design',
      uses: 1,
      sessions: 1,
      cost: { value: null, label: 'estimated', reason: 'no_responses' }
    }
  ],
  subagents: [
    { type: 'Explore', runs: 3 },
    { type: null, runs: 1 }
  ],
  sessions: [
    projectSessionRow(),
    projectSessionRow({ sessionId: 'ps-2', title: null, cost: cost(3_000_000) })
  ],
  ...extra
})

/** A project kept in Labels with no sessions (OD28): ok, headline null, empty sections. */
export const unusedProjectDetail = (extra: Partial<ProjectDetail> = {}): ProjectDetail =>
  idleProjectDetail({
    name: 'scratch',
    kind: 'unused',
    firstActivity: null,
    lastActivity: null,
    ...extra
  })

/** A project with sessions but no usage in the range. */
export const idleProjectDetail = (extra: Partial<ProjectDetail> = {}): ProjectDetail =>
  projectDetail({
    headline: null,
    costSeries: { models: [], buckets: [] },
    byModel: [],
    byTask: [],
    byTaskType: [],
    byTag: [],
    topSessions: [],
    skills: [],
    subagents: [],
    sessions: [],
    ...extra
  })

export const labelSummary = (extra: Partial<LabelSummary> = {}): LabelSummary => ({
  project: [
    { name: 'payments-api', sessions: 24 },
    { name: 'archive', sessions: 0 }
  ],
  taskType: [{ name: 'Bug fix', sessions: 14 }],
  task: [],
  tag: [
    { name: 'bugfix', sessions: 12 },
    { name: 'auth', sessions: 1 },
    { name: 'release-q1', sessions: 0 }
  ],
  ...extra
})

export const sessionDetail = (extra: Partial<SessionDetail> = {}): SessionDetail => ({
  sessionId: 's1',
  importedTitle: 'Login redirect loop',
  startedAt: '2026-11-18T14:05:00.000Z',
  endedAt: '2026-11-18T15:17:00.000Z',
  cwd: '/Users/me/code/payments-api',
  gitBranch: 'fix/login-redirect',
  claudeVersion: '2.1.308',
  entrypoint: 'cli',
  labels: {
    title: 'Fix login redirect',
    project: 'payments-api',
    task: 'JIRA-123',
    taskTypes: ['Bug fix'],
    tags: ['auth', 'bugfix'],
    rating: null,
    note: null
  },
  defaultProject: 'payments-api',
  labelsUpdatedAt: null,
  options: {
    projects: [
      { name: 'payments-api', sessions: 24 },
      { name: 'docs-site', sessions: 11 }
    ],
    tasks: [{ name: 'JIRA-123', sessions: 4 }],
    tags: [
      { name: 'bugfix', sessions: 12 },
      { name: 'auth', sessions: 6 },
      { name: 'refactor', sessions: 9 }
    ],
    taskTypes: [
      { name: 'Bug fix', sessions: 14 },
      { name: 'Research', sessions: 6 }
    ]
  },
  summary: {
    cost: {
      value: 6_200_000,
      label: 'estimated',
      uncostedMessages: 2,
      main: { value: 5_670_000, label: 'estimated' },
      subagent: { value: 530_000, label: 'estimated' }
    },
    tokens: {
      input: { value: 182_000, label: 'measured' },
      output: { value: 41_000, label: 'measured' },
      cacheRead: { value: 2_310_000, label: 'measured' },
      cacheWrite: { value: 96_000, label: 'measured' },
      total: { value: 2_629_000, label: 'measured' }
    },
    durationMs: { value: 72 * 60_000, label: 'measured' },
    activeMs: { value: 48 * 60_000, label: 'measured' },
    turns: { value: 8, label: 'measured' },
    toolCalls: { value: 40, label: 'measured' },
    erroredToolCalls: { value: 2, label: 'measured' },
    linesAdded: { value: 112, label: 'measured' },
    linesRemoved: { value: 48, label: 'measured' },
    models: [
      {
        model: 'claude-opus-5-5',
        tokens: { value: 2_310_000, label: 'measured' },
        cost: { value: 5_480_000, label: 'estimated' },
        costShare: 0.88
      },
      {
        model: 'claude-haiku-5-5',
        tokens: { value: 319_000, label: 'measured' },
        cost: { value: 720_000, label: 'estimated' },
        costShare: 0.12
      }
    ],
    skills: [
      {
        skill: 'debugging',
        calls: 2,
        tokens: { value: 610_000, label: 'measured' },
        cost: { value: 1_840_000, label: 'estimated' },
        subagentCost: 410_000,
        costShare: 0.3
      },
      {
        skill: 'testing',
        calls: 1,
        tokens: { value: null, label: 'measured', reason: 'no_responses' },
        cost: { value: null, label: 'estimated', reason: 'no_responses' },
        subagentCost: null,
        costShare: null
      },
      {
        skill: null,
        calls: 0,
        tokens: { value: 2_019_000, label: 'measured' },
        cost: { value: 4_360_000, label: 'estimated' },
        subagentCost: null,
        costShare: 0.7
      }
    ],
    subagents: [
      {
        agentId: 'a1',
        type: 'Explore',
        skills: ['debugging'],
        models: ['claude-haiku-5-5'],
        tokens: { value: 90_000, label: 'measured' },
        cost: { value: 530_000, label: 'estimated' },
        toolCalls: 9,
        errored: { value: 1, label: 'measured' }
      }
    ],
    mcpServers: [{ server: 'docs', calls: 3, errored: { value: 1, label: 'measured' } }],
    tools: [
      {
        kind: 'tool',
        name: 'Read',
        calls: 14,
        errors: { value: 0, label: 'measured' },
        tokens: { value: 900_000, label: 'measured' },
        cost: { value: 2_100_000, label: 'estimated' },
        costShare: 0.34
      },
      {
        kind: 'tool',
        name: 'Bash',
        calls: 11,
        errors: { value: 2, label: 'measured' },
        tokens: { value: 700_000, label: 'measured' },
        cost: { value: 1_500_000, label: 'estimated' },
        costShare: 0.24
      },
      {
        kind: 'tool',
        name: 'Grep',
        calls: 2,
        errors: { value: 0, label: 'measured' },
        tokens: { value: null, label: 'measured', reason: 'no_responses' },
        cost: { value: null, label: 'estimated', reason: 'no_responses' },
        costShare: null
      },
      {
        kind: 'several',
        name: '',
        calls: null,
        errors: null,
        tokens: { value: 600_000, label: 'measured' },
        cost: { value: 1_400_000, label: 'estimated' },
        costShare: 0.23
      },
      {
        kind: 'none',
        name: '',
        calls: null,
        errors: null,
        tokens: { value: 429_000, label: 'measured' },
        cost: { value: 1_200_000, label: 'estimated' },
        costShare: 0.19
      }
    ],
    spentOnErrors: {
      cost: { value: 930_000, label: 'estimated' },
      tokens: { value: 210_000, label: 'measured' },
      share: 0.15,
      responses: 2,
      unpriced: 0,
      turns: [
        {
          turnId: 'u3',
          turnNumber: 3,
          tools: ['Edit', 'Bash'],
          cost: { value: 930_000, label: 'estimated' }
        }
      ]
    },
    filesTouched: 6,
    branches: [
      { name: 'fix/login-redirect', turns: 7 },
      { name: 'main', turns: 1 }
    ],
    compactions: [
      {
        occurredAt: '2026-11-18T14:40:00.000Z',
        trigger: 'auto',
        tokensBefore: 229_464,
        tokensAfter: 29_203
      }
    ],
    thinkingTokens: { value: 12_000, label: 'measured' },
    rejectedToolCalls: { value: 1, label: 'measured' },
    apiMs: { value: 20 * 60_000, label: 'measured' },
    efforts: [{ effort: 'medium', responses: 30 }]
  },
  ...extra
})

export const callRow = (extra: Partial<CallRow> = {}): CallRow => ({
  toolUseId: 'tu1',
  tool: 'Bash',
  mcpServer: null,
  outcome: 'succeeded',
  occurredAt: '2026-11-18T14:10:05.000Z',
  turnId: 'u1',
  turnNumber: 1,
  where: { kind: 'main' },
  responseCost: { value: 120_000, label: 'estimated' },
  sharedBy: 1,
  run: null,
  ...extra
})

export const callPage = (extra: Partial<CallPage> = {}): CallPage => {
  const rows = extra.rows ?? [
    callRow(),
    callRow({
      toolUseId: 'tu2',
      tool: 'Edit',
      outcome: 'errored',
      turnId: 'u2',
      turnNumber: 2,
      sharedBy: 2,
      responseCost: { value: 480_000, label: 'estimated' }
    })
  ]
  return {
    rows,
    total: rows.length,
    toolCounts: [
      { tool: 'Bash', calls: 1 },
      { tool: 'Edit', calls: 1 }
    ],
    responses: { count: 2, cost: { value: 600_000, label: 'estimated' }, unpriced: 0 },
    ...extra
  }
}

export const turnFigures = (extra: Partial<TurnFigures> = {}): TurnFigures => ({
  rows: [
    {
      turnId: 'u1',
      number: 1,
      promptedAt: '2026-11-18T14:05:00.000Z',
      durationMs: { value: 95_000, label: 'measured' },
      tokens: { value: 120_000, label: 'measured' },
      cost: { value: 600_000, label: 'estimated' },
      toolCalls: 2,
      tools: [
        { name: 'Bash', calls: 1 },
        { name: 'Edit', calls: 1 }
      ],
      erroredCalls: 1,
      erroredTools: ['Edit'],
      erroredCost: { value: 480_000, label: 'estimated' },
      skills: [],
      hasCompaction: false,
      subagentRuns: []
    }
  ],
  ...extra
})

type TranscriptTurnsOk = Extract<TranscriptTurnsResult, { ok: true }>['data']

/** A turn the transcript reader found, joined with its stored figures (the first stored row by default). */
export const turnSummary = (extra: Partial<TurnSummary> = {}): TurnSummary => ({
  turnId: 'u1',
  number: 1,
  preview: 'Fix the login redirect',
  kinds: ['prompt', 'text', 'tool_call'],
  entries: 4,
  figures: turnFigures().rows[0],
  ...extra
})

/** A `transcript:turns` ok result; `matched` and `total` default to the page's length. */
export const turnsPage = (
  turns: TurnSummary[],
  extra: Partial<Extract<TranscriptTurnsOk, { status: 'ok' }>> = {}
): { ok: true; data: Extract<TranscriptTurnsOk, { status: 'ok' }> } => ({
  ok: true,
  data: {
    status: 'ok',
    total: turns.length,
    matched: turns.length,
    turns,
    toolCounts: [
      { tool: 'Bash', calls: 1 },
      { tool: 'Edit', calls: 1 }
    ],
    skippedLines: 0,
    ...extra
  }
})

type Entry = TranscriptEntry
type ToolEntry = Extract<Entry, { kind: 'tool' }>
type SubagentEntry = Extract<Entry, { kind: 'subagent' }>

/** A tool entry of an expanded turn; a Bash call that succeeded unless told otherwise. */
export const toolEntry = (extra: Partial<ToolEntry> = {}): ToolEntry => ({
  kind: 'tool',
  callKey: 'tu1',
  tool: 'Bash',
  mcpServer: null,
  at: '2026-11-18T14:10:05.000Z',
  input: { summary: 'npm test' },
  output: 'ok',
  outputTruncated: false,
  outcome: 'succeeded',
  responseCost: { value: 120_000, label: 'estimated' },
  sharedBy: 1,
  ...extra
})

/** A subagent entry with a finished run. */
export const subagentEntry = (extra: Partial<SubagentEntry> = {}): SubagentEntry => ({
  kind: 'subagent',
  callKey: 'ag1',
  agentId: 'a1',
  agentType: 'Explore',
  description: 'Find the login code',
  run: {
    agentId: 'a1',
    agentType: 'Explore',
    cost: { value: 300_000, label: 'estimated' },
    tokens: { value: 50_000, label: 'measured' },
    toolCalls: 3,
    errored: { value: 1, label: 'measured' }
  },
  entries: [{ kind: 'text', text: 'Looking in src/auth' }],
  ...extra
})

/** A `transcript:turn` ok result with these entries. */
export const turnContent = (entries: TranscriptEntry[], turnId: string | null = 'u1') => ({
  ok: true as const,
  data: { status: 'ok' as const, content: { turnId, entries } }
})

/** A `transcript:find` ok result. */
export const findResult = (matches: { turnId: string | null; count: number; index: number }[]) => ({
  ok: true as const,
  data: { status: 'ok' as const, matches }
})

/** Installs a window.api mock; returns the spies. */
export function installApi(status: ConsentState['status'] = 'granted') {
  const leaveListeners = new Set<(kind: LeaveKind) => void>()
  const api = {
    ping: vi.fn(),
    quit: vi.fn().mockResolvedValue({ ok: true }),
    consent: {
      get: vi.fn().mockResolvedValue(consentState(status)),
      grant: vi.fn().mockResolvedValue(consentState('granted')),
      revoke: vi.fn().mockResolvedValue(consentState('revoked'))
    },
    import: {
      status: vi.fn().mockResolvedValue({
        state: 'done',
        progress: null,
        job: 'sync',
        recalc: null,
        summary: null,
        error: null,
        lastSyncedAt: null,
        sourcesChangedSinceSync: false
      }),
      start: vi.fn().mockResolvedValue({ started: true })
    },
    sources: {
      default: vi.fn().mockResolvedValue({ path: '/Users/me/.claude' }),
      list: vi.fn().mockResolvedValue({ ok: true, sources: [sourceInfo()] }),
      browse: vi.fn().mockResolvedValue({ path: null }),
      add: vi.fn().mockResolvedValue({ ok: true, id: 's2', path: '/x', code: 'ok' }),
      remove: vi.fn().mockResolvedValue({ ok: true }),
      completeSetup: vi.fn().mockResolvedValue({ ok: true, started: true })
    },
    data: {
      summary: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          dbSizeBytes: 0,
          sessions: 0,
          messages: 0,
          labelledSessions: 0,
          sessionsWithUnpricedUsage: 0,
          sessionsWithoutActivityTime: 0,
          oldestActivity: null,
          newestActivity: null
        }
      })
    },
    database: { delete: vi.fn().mockResolvedValue({ ok: true }) },
    retention: {
      get: vi.fn().mockResolvedValue({ days: null }),
      preview: vi.fn().mockResolvedValue({ ok: true, sessionsToDelete: 0, direction: 'same' }),
      save: vi.fn().mockResolvedValue({ ok: true, sessionsDeleted: 0, direction: 'same' })
    },
    pricing: {
      get: vi.fn().mockResolvedValue({
        loadError: null,
        asOf: null,
        sourceUrl: null,
        models: [],
        rules: null,
        detected: null,
        costState: 'current',
        recalc: null,
        lastRecalculatedAt: null
      }),
      setRates: vi.fn().mockResolvedValue({ ok: true }),
      resetModel: vi.fn().mockResolvedValue({ ok: true }),
      resetAll: vi.fn().mockResolvedValue({ ok: true }),
      recalculate: vi.fn().mockResolvedValue({ ok: false, code: 'not_stale' })
    },
    dashboard: { get: vi.fn().mockResolvedValue({ ok: true, data: fullDashboard() }) },
    projects: {
      list: vi.fn().mockResolvedValue({ ok: true, data: projectPage() }),
      detail: vi.fn().mockResolvedValue({ ok: false, error: 'not_found' }),
      export: vi.fn().mockResolvedValue({ ok: true, status: 'cancelled' })
    },
    sessions: {
      list: vi.fn().mockResolvedValue({ ok: true, data: sessionPage() }),
      get: vi.fn().mockResolvedValue({ ok: true, data: sessionDetail() }),
      update: vi.fn(),
      bulkUpdate: vi.fn(),
      subagentDescriptions: vi
        .fn()
        .mockResolvedValue({ ok: true, data: { a1: 'Find the redirect' } }),
      calls: vi.fn().mockResolvedValue({ ok: true, data: callPage() }),
      turnFigures: vi.fn().mockResolvedValue({ ok: true, data: turnFigures() })
    },
    transcript: {
      turns: vi.fn().mockResolvedValue({
        ok: true,
        data: { status: 'missing', reason: 'file_missing' }
      }),
      turn: vi.fn().mockResolvedValue({
        ok: true,
        data: { status: 'missing', reason: 'file_missing' }
      }),
      find: vi.fn().mockResolvedValue({
        ok: true,
        data: { status: 'missing', reason: 'file_missing' }
      })
    },
    labels: {
      list: vi.fn().mockResolvedValue({ ok: true, data: labelSummary() }),
      add: vi.fn(),
      rename: vi.fn(),
      delete: vi.fn()
    },
    leaveGuard: {
      setUnsaved: vi.fn().mockResolvedValue(undefined),
      confirm: vi.fn().mockResolvedValue(undefined),
      /** Call `leaveGuard.request('close')` to simulate main holding back a close. */
      onLeaveRequested: vi.fn((listener: (kind: LeaveKind) => void) => {
        leaveListeners.add(listener)
        return () => leaveListeners.delete(listener)
      }),
      request: (kind: LeaveKind) => leaveListeners.forEach((l) => l(kind))
    },
    diagnostics: {
      info: vi.fn().mockResolvedValue({
        logFolder: '/Users/me/Logs/Cognivo',
        appVersion: '0.4.0',
        dbSchemaVersion: 12
      }),
      reveal: vi.fn().mockResolvedValue(undefined)
    },
    log: { write: vi.fn() }
  }
  ;(window as unknown as { api: unknown }).api = api
  return api
}
