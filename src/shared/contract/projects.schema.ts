import { z } from 'zod'
import { dashboardSelectionSchema } from './dashboard.schema'

/** projects:list. The range rules that need a clock run after this, in parseDashboardRequest. */
export const projectListRequestSchema = z.object({ selection: dashboardSelectionSchema })
export type ProjectListRequest = z.output<typeof projectListRequestSchema>
