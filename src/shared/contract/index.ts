/** Single source of truth for IPC between main, preload and renderer. No Node/DOM imports. */

import { appChannels, type AppApi } from './app'
import { consentChannels, type ConsentApi } from './consent'
import { dashboardChannels, type DashboardApi } from './dashboard'
import { dataChannels, type DataApi } from './data'
import { importChannels, type ImportApi } from './import'
import { labelsChannels, type LabelsApi } from './labels'
import { logChannels, type LogApi } from './log'
import { pricingChannels, type PricingApi } from './pricing'
import { projectsChannels, type ProjectsApi } from './projects'
import { sessionsChannels, type SessionsApi } from './sessions'
import { sourcesChannels, type SourcesApi } from './sources'
import { transcriptChannels, type TranscriptApi } from './transcript'

export const IPC_CHANNELS = {
  ...appChannels,
  ...consentChannels,
  ...importChannels,
  ...logChannels,
  ...dashboardChannels,
  ...sourcesChannels,
  ...dataChannels,
  ...pricingChannels,
  ...sessionsChannels,
  ...transcriptChannels,
  ...labelsChannels,
  ...projectsChannels
} as const

export interface Api
  extends
    AppApi,
    ConsentApi,
    ImportApi,
    LogApi,
    DashboardApi,
    SourcesApi,
    DataApi,
    PricingApi,
    SessionsApi,
    TranscriptApi,
    LabelsApi,
    ProjectsApi {}

export { PING_MAX_LENGTH } from '../app'
export { DASHBOARD_RANGES } from '../dashboard'
export { LABEL_KINDS, LABEL_LIMITS } from '../labels'
export { SESSION_PAGE_SIZE, SESSION_SORTS } from '../sessions'

export type * from './app'
export type * from './calls'
export type * from './common'
export type * from './consent'
export type * from './dashboard'
export type * from './data'
export type * from './import'
export type * from './labels'
export type * from './log'
export type * from './pricing'
export type * from './projects'
export type * from './sessions'
export type * from './sources'
export type * from './transcript'
export type * from './turn-figures'
