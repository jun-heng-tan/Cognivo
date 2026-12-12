import { describe, expect, expectTypeOf, it } from 'vitest'
import type { z } from 'zod'
import { databaseDeleteRequestSchema, setUnsavedSchema } from '../../src/shared/contract/app.schema'
import { callQuerySchema } from '../../src/shared/contract/calls.schema'
import { dashboardSelectionSchema } from '../../src/shared/contract/dashboard.schema'
import { retentionRequestSchema } from '../../src/shared/contract/data.schema'
import {
  bulkEditSchema,
  labelAddSchema,
  labelUpdateSchema
} from '../../src/shared/contract/labels.schema'
import { logWriteSchema } from '../../src/shared/contract/log.schema'
import {
  projectDetailRequestSchema,
  projectExportRequestSchema,
  projectListRequestSchema
} from '../../src/shared/contract/projects.schema'
import {
  ratingFilterSchema,
  sessionListQuerySchema
} from '../../src/shared/contract/sessions.schema'
import {
  transcriptFindQuerySchema,
  transcriptTurnsQuerySchema,
  turnFiltersSchema
} from '../../src/shared/contract/transcript.schema'
import type {
  Api,
  BulkEdit,
  CallQuery,
  DashboardSelection,
  LabelAdd,
  LabelUpdate,
  LogWriteRequest,
  ProjectDetailRequest,
  ProjectExportRequest,
  ProjectListRequest,
  SessionListQuery,
  TranscriptFindQuery,
  TranscriptTurnsQuery,
  TurnFilters
} from '../../src/shared/ipc-contract'

// What the renderer is allowed to send is exactly what the schema accepts, and what a handler gets is
// exactly the contract type. A drift between a schema and its contract type fails the typecheck here.
describe('schema and contract types agree', () => {
  it('request types equal the schema input and output', () => {
    expectTypeOf<LabelUpdate>().toEqualTypeOf<z.input<typeof labelUpdateSchema>>()
    expectTypeOf<LabelUpdate>().toEqualTypeOf<z.output<typeof labelUpdateSchema>>()
    expectTypeOf<LabelAdd>().toEqualTypeOf<z.output<typeof labelAddSchema>>()
    expectTypeOf<BulkEdit>().toEqualTypeOf<z.output<typeof bulkEditSchema>>()
    expectTypeOf<CallQuery>().toEqualTypeOf<z.output<typeof callQuerySchema>>()
    expectTypeOf<SessionListQuery>().toEqualTypeOf<z.input<typeof sessionListQuerySchema>>()
    expectTypeOf<DashboardSelection>().toEqualTypeOf<z.input<typeof dashboardSelectionSchema>>()
    expectTypeOf<ProjectListRequest>().toEqualTypeOf<z.input<typeof projectListRequestSchema>>()
    expectTypeOf<ProjectDetailRequest>().toEqualTypeOf<z.input<typeof projectDetailRequestSchema>>()
    expectTypeOf<ProjectExportRequest>().toEqualTypeOf<z.input<typeof projectExportRequestSchema>>()
    expectTypeOf<TurnFilters>().toEqualTypeOf<z.output<typeof turnFiltersSchema>>()
    expectTypeOf<TranscriptTurnsQuery>().toEqualTypeOf<
      z.output<typeof transcriptTurnsQuerySchema>
    >()
    expectTypeOf<TranscriptFindQuery>().toEqualTypeOf<z.output<typeof transcriptFindQuerySchema>>()
  })

  it('Api arguments are accepted by the schemas', () => {
    expectTypeOf<Parameters<Api['sessions']['update']>[0]>().toEqualTypeOf<LabelUpdate>()
    expectTypeOf<Parameters<Api['sessions']['list']>[0]>().toEqualTypeOf<SessionListQuery>()
    expectTypeOf<Parameters<Api['sessions']['calls']>[0]>().toEqualTypeOf<CallQuery>()
    expectTypeOf<Parameters<Api['dashboard']['get']>[0]>().toEqualTypeOf<DashboardSelection>()
    expectTypeOf<Parameters<Api['projects']['list']>[0]>().toEqualTypeOf<ProjectListRequest>()
    expectTypeOf<Parameters<Api['projects']['detail']>[0]>().toEqualTypeOf<ProjectDetailRequest>()
    expectTypeOf<Parameters<Api['projects']['export']>[0]>().toEqualTypeOf<ProjectExportRequest>()
    // The log request is filter-not-reject, so the schema accepts anything the Api type allows.
    expectTypeOf<LogWriteRequest>().toExtend<z.input<typeof logWriteSchema>>()
  })
})

const filters = {
  prompts: false,
  slash: false,
  toolCalls: false,
  tools: [],
  errors: false,
  subagents: false,
  compaction: false
}

describe('schemas', () => {
  it('refuses an unknown key in turn filters but strips one from a turns query', () => {
    expect(turnFiltersSchema.safeParse({ ...filters, extra: 1 }).success).toBe(false)
    const q = transcriptTurnsQuerySchema.parse({ sessionId: 's', offset: 0, limit: 5, extra: 1 })
    expect(q).toEqual({ sessionId: 's', offset: 0, limit: 5 })
  })

  it('accepts missing filters but not null filters', () => {
    const base = { sessionId: 's', offset: 0, limit: 5 }
    expect(transcriptTurnsQuerySchema.safeParse(base).success).toBe(true)
    expect(transcriptTurnsQuerySchema.safeParse({ ...base, filters: null }).success).toBe(false)
    expect(transcriptTurnsQuerySchema.safeParse({ ...base, filters }).success).toBe(true)
  })

  it('trims a find query before checking its length', () => {
    expect(transcriptFindQuerySchema.parse({ sessionId: 's', query: '  hi  ' }).query).toBe('hi')
    expect(transcriptFindQuerySchema.safeParse({ sessionId: 's', query: '   ' }).success).toBe(
      false
    )
  })

  it('needs the days key but allows null (Forever)', () => {
    expect(retentionRequestSchema.safeParse({}).success).toBe(false)
    expect(retentionRequestSchema.safeParse({ days: null }).success).toBe(true)
    expect(retentionRequestSchema.safeParse({ days: 36501 }).success).toBe(false)
    expect(retentionRequestSchema.safeParse({ days: 1.5 }).success).toBe(false)
  })

  it('lets any confirm value through to the handler', () => {
    for (const confirm of [undefined, 'delete', 5, null, {}]) {
      expect(databaseDeleteRequestSchema.safeParse({ confirm }).success).toBe(true)
    }
  })

  it('reads anything but true as "no unsaved edits"', () => {
    expect(setUnsavedSchema.parse(true)).toBe(true)
    for (const v of [false, 'true', 1, null, undefined])
      expect(setUnsavedSchema.parse(v)).toBe(false)
  })

  it('bounds a rating range to 1..5 with min <= max', () => {
    expect(ratingFilterSchema.safeParse({ min: 2, max: 4 }).success).toBe(true)
    expect(ratingFilterSchema.safeParse({ min: 4, max: 2 }).success).toBe(false)
    expect(ratingFilterSchema.safeParse({ min: 0, max: 3 }).success).toBe(false)
    expect(ratingFilterSchema.safeParse('not_rated').success).toBe(true)
    expect(ratingFilterSchema.safeParse('rated').success).toBe(false)
  })

  it('needs real calendar days in order for a custom dashboard span', () => {
    const custom = (from: string, to: string) => ({ range: 'custom', from, to })
    expect(dashboardSelectionSchema.safeParse(custom('2026-02-01', '2026-02-28')).success).toBe(
      true
    )
    expect(dashboardSelectionSchema.safeParse(custom('2026-02-30', '2026-03-01')).success).toBe(
      false
    )
    expect(dashboardSelectionSchema.safeParse(custom('2026-03-02', '2026-03-01')).success).toBe(
      false
    )
    expect(dashboardSelectionSchema.parse({ range: '7d', from: 'x' })).toEqual({ range: '7d' })
  })

  it('needs a valid selection in a projects list request and strips extra keys', () => {
    expect(projectListRequestSchema.safeParse({}).success).toBe(false)
    expect(projectListRequestSchema.safeParse({ selection: { range: '90d' } }).success).toBe(false)
    expect(
      projectListRequestSchema.safeParse({
        selection: { range: 'custom', from: '2026-03-02', to: '2026-03-01' }
      }).success
    ).toBe(false)
    expect(projectListRequestSchema.parse({ selection: { range: '7d' }, extra: 1 })).toEqual({
      selection: { range: '7d' }
    })
  })

  it('needs a selection and a non-empty project in a projects detail request and strips extra keys', () => {
    expect(projectDetailRequestSchema.safeParse({ selection: { range: '7d' } }).success).toBe(false)
    expect(
      projectDetailRequestSchema.safeParse({ selection: { range: '7d' }, project: '' }).success
    ).toBe(false)
    expect(projectDetailRequestSchema.safeParse({ project: 'App' }).success).toBe(false)
    expect(
      projectDetailRequestSchema.safeParse({
        selection: { range: '7d' },
        project: 'x'.repeat(1001)
      }).success
    ).toBe(false)
    expect(
      projectDetailRequestSchema.parse({ selection: { range: 'all' }, project: 'App', extra: 1 })
    ).toEqual({ selection: { range: 'all' }, project: 'App' })
  })

  it('needs a kind, a selection and the field of its kind in a projects export request', () => {
    const ok = (v: unknown): boolean => projectExportRequestSchema.safeParse(v).success
    expect(ok({ selection: { range: '7d' }, search: '' })).toBe(false)
    expect(ok({ kind: 'csv', selection: { range: '7d' }, search: '' })).toBe(false)
    expect(ok({ kind: 'list', selection: { range: '7d' } })).toBe(false)
    expect(ok({ kind: 'list', selection: { range: '90d' }, search: '' })).toBe(false)
    expect(ok({ kind: 'list', selection: { range: '7d' }, search: 'x'.repeat(201) })).toBe(false)
    expect(ok({ kind: 'list', selection: { range: '7d' }, search: 'x'.repeat(200) })).toBe(true)
    expect(ok({ kind: 'detail', selection: { range: '7d' }, project: '' })).toBe(false)
    expect(ok({ kind: 'detail', selection: { range: '7d' }, search: 'a' })).toBe(false)
    expect(
      projectExportRequestSchema.parse({
        kind: 'detail',
        selection: { range: 'all' },
        project: 'App',
        search: 'ignored'
      })
    ).toEqual({ kind: 'detail', selection: { range: 'all' }, project: 'App' })
  })

  it('drops bad log fields but rejects too many fields', () => {
    const ok = logWriteSchema.parse({
      level: 'info',
      event: 'ui.clicked',
      fields: { count: 3, flag: true, free: 'free text with spaces', nan: NaN }
    })
    expect(ok.fields).toEqual({ count: 3, flag: true })
    const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i]))
    expect(logWriteSchema.safeParse({ level: 'info', event: 'e', fields: many }).success).toBe(
      false
    )
    expect(logWriteSchema.safeParse({ level: 'debug', event: 'e' }).success).toBe(false)
  })
})
