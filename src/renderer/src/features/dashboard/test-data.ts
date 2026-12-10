import type { DashboardData } from '../../../../shared/ipc-contract'

/** Builders for component tests. */
export function fullDashboard(over: Partial<DashboardData> = {}): DashboardData {
  return {
    range: {
      id: '30d',
      fromIso: '2026-10-01T00:00:00.000Z',
      toIso: '2026-10-31T12:00:00.000Z',
      granularity: 'day',
      timeZone: 'UTC'
    },
    headline: {
      spend: {
        microUsd: 12_000_000,
        label: 'estimated',
        sessionCount: 3,
        unpricedCount: 0,
        incompleteCount: 0
      },
      sessions: { value: 5, label: 'measured' },
      projects: { value: 2, label: 'measured' },
      toolErrorRate: { value: null, label: 'measured', reason: 'no_tool_calls', toolCalls: 0 }
    },
    points: [
      { bucketStart: '2026-10-01T00:00:00.000Z', microUsd: 1_000_000 },
      { bucketStart: '2026-10-02T00:00:00.000Z', microUsd: null },
      { bucketStart: '2026-10-03T00:00:00.000Z', microUsd: 2_000_000 }
    ],
    pointsLabel: 'measured',
    byProject: [{ name: 'alpha', microUsd: 9_000_000, share: 0.75, label: 'measured' }],
    byModel: [
      {
        model: 'claude-sonnet',
        microUsd: 10_000_000,
        requests: 10,
        label: 'measured',
        sessions: 2,
        avgMicroUsdPerSession: 5_000_000,
        tokens: { input: 1000, output: 2000, cache_read: 900000, cache_creation: 3000 }
      },
      {
        model: 'mystery-model',
        microUsd: null,
        requests: 2,
        label: 'estimated',
        sessions: 1,
        avgMicroUsdPerSession: null,
        reason: 'unpriced',
        tokens: { input: null, output: null, cache_read: null, cache_creation: null }
      }
    ],
    tokenMix: [
      {
        kind: 'input',
        tokens: 1000,
        label: 'measured'
      },
      {
        kind: 'output',
        tokens: 2000,
        label: 'measured'
      },
      {
        kind: 'cache_creation',
        tokens: 3000,
        label: 'measured'
      },
      {
        kind: 'cache_read',
        tokens: 900000,
        label: 'measured'
      }
    ],
    costsStale: false,
    ...over
  }
}

export function emptyDashboard(): DashboardData {
  return fullDashboard({
    headline: {
      spend: {
        microUsd: null,
        label: 'estimated',
        sessionCount: 0,
        unpricedCount: 0,
        incompleteCount: 0,
        reason: 'no_usage'
      },
      sessions: { value: 0, label: 'measured' },
      projects: { value: 0, label: 'measured' },
      toolErrorRate: { value: null, label: 'measured', reason: 'no_activity', toolCalls: 0 }
    },
    points: [],
    byProject: [],
    byModel: [],
    tokenMix: [],
    costsStale: false
  })
}
