import type { DashboardRangeInfo, SessionListQuery } from '@shared/ipc-contract'
import { rangeDays } from '@renderer/app/ranges'

/** Every Sessions filter and the search, so old filters never narrow the result (OD31). Sort is kept. */
export type ProjectSessionsFilter = Pick<
  SessionListQuery,
  'search' | 'projects' | 'models' | 'taskTypes' | 'tasks' | 'tags' | 'rating' | 'from' | 'to'
>

export type BreakdownKind = 'task' | 'taskType' | 'tag'

const KEY = { task: 'tasks', taskType: 'taskTypes', tag: 'tags' } as const

/** The longest name a Sessions filter accepts (sessions.schema.ts). */
export const MAX_FILTER_NAME = 200

/**
 * The Sessions filters for one breakdown row (PD9): the project, that value, and the range's local
 * days (none for All history). Sessions filters by start date, so counts can differ at the edges.
 */
export function sessionsFilterFor(
  project: string,
  kind: BreakdownKind,
  value: string,
  range: DashboardRangeInfo
): ProjectSessionsFilter {
  return {
    search: '',
    models: [],
    rating: null,
    projects: [project],
    tasks: [],
    taskTypes: [],
    tags: [],
    [KEY[kind]]: [value],
    ...rangeDays(range)
  }
}
