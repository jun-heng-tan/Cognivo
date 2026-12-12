import { z } from 'zod'
import { dashboardSelectionSchema } from './dashboard.schema'

/** projects:list. The range rules that need a clock run after this, in parseDashboardRequest. */
export const projectListRequestSchema = z.object({ selection: dashboardSelectionSchema })
export type ProjectListRequest = z.output<typeof projectListRequestSchema>

/** projects:detail. The project is matched by name ignoring case (PD7); folder names can exceed label limits. */
export const projectDetailRequestSchema = z.object({
  selection: dashboardSelectionSchema,
  project: z.string().min(1).max(1000)
})
export type ProjectDetailRequest = z.output<typeof projectDetailRequestSchema>
