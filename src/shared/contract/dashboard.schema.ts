import { z } from 'zod'
import { DASHBOARD_RANGES } from '../dashboard'
import { ymdSchema } from './common.schema'

/**
 * A preset period, or a custom span of whole local days ('YYYY-MM-DD', inclusive) with from <= to.
 * The rules that depend on today (a `from` in the future, clamping `to`) need a clock and a time
 * zone, so they run after this in `parseDashboardRequest`.
 */
export const dashboardSelectionSchema = z.union([
  z.object({ range: z.enum(DASHBOARD_RANGES) }),
  z
    .object({ range: z.literal('custom'), from: ymdSchema, to: ymdSchema })
    .refine((span) => span.from <= span.to)
])
export type DashboardSelection = z.output<typeof dashboardSelectionSchema>
