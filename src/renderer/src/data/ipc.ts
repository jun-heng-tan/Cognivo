import type {
  TranscriptFindQuery,
  TranscriptFindResult,
  TranscriptTurnQuery,
  TranscriptTurnResult,
  TranscriptTurnsQuery,
  TranscriptTurnsResult,
  BootInfo,
  BulkEdit,
  BulkUpdateResult,
  CallQuery,
  CallsResult,
  RecoveryActionResult,
  ConsentState,
  DashboardResult,
  DataSummaryResult,
  DatabaseDeleteResult,
  PricingGetResult,
  PricingRecalculateResult,
  PricingSetRatesResult,
  PricingTokenRates,
  RetentionPreviewResult,
  RetentionSaveResult,
  RetentionSetting,
  DiagnosticsInfo,
  DashboardSelection,
  ProjectDetailRequest,
  ProjectDetailResult,
  ProjectExportRequest,
  ProjectExportResult,
  ProjectListRequest,
  ProjectListResult,
  ImportRunStatus,
  ImportStartResult,
  PingResponse,
  SourceAddResult,
  SourceCompleteSetupResult,
  SourceRemoveResult,
  SourcesListResult,
  SessionListQuery,
  SessionListResult,
  SessionDetailResult,
  SessionUpdateResult,
  SubagentDescriptionsResult,
  TurnFiguresResult,
  LabelAdd,
  LabelAddResult,
  LabelDelete,
  LabelDeleteResult,
  LabelRename,
  LabelRenameResult,
  LabelsListResult,
  LabelUpdate,
  LeaveKind,
  LogWriteRequest
} from '@shared/ipc-contract'

/** The one place the renderer touches window.api. */
export const ipc = {
  ping: (message: string): Promise<PingResponse> => window.api.ping({ message }),
  appQuit: (): Promise<RecoveryActionResult> => window.api.quit(),
  logWrite: (request: LogWriteRequest): Promise<void> => window.api.log.write(request),
  consentGet: (): Promise<ConsentState> => window.api.consent.get(),
  consentGrant: (): Promise<ConsentState> => window.api.consent.grant(),
  consentRevoke: (): Promise<ConsentState> => window.api.consent.revoke(),
  importStatus: (): Promise<ImportRunStatus> => window.api.import.status(),
  importStart: (): Promise<ImportStartResult> => window.api.import.start(),
  dashboardGet: (selection: DashboardSelection): Promise<DashboardResult> =>
    window.api.dashboard.get(selection),
  projects: {
    list: (request: ProjectListRequest): Promise<ProjectListResult> =>
      window.api.projects.list(request),
    detail: (request: ProjectDetailRequest): Promise<ProjectDetailResult> =>
      window.api.projects.detail(request),
    export: (request: ProjectExportRequest): Promise<ProjectExportResult> =>
      window.api.projects.export(request)
  },
  bootGet: (): Promise<BootInfo> => window.api.boot.get(),
  diagnostics: {
    info: (): Promise<DiagnosticsInfo> => window.api.diagnostics.info(),
    reveal: (): Promise<void> => window.api.diagnostics.reveal()
  },
  recoveryReset: (): Promise<RecoveryActionResult> => window.api.recovery.reset(),
  recoveryQuit: (): Promise<RecoveryActionResult> => window.api.recovery.quit(),
  sources: {
    default: (): Promise<{ path: string }> => window.api.sources.default(),
    list: (): Promise<SourcesListResult> => window.api.sources.list(),
    browse: (): Promise<{ path: string | null }> => window.api.sources.browse(),
    add: (path: string): Promise<SourceAddResult> => window.api.sources.add(path),
    remove: (id: string): Promise<SourceRemoveResult> => window.api.sources.remove(id),
    completeSetup: (path: string): Promise<SourceCompleteSetupResult> =>
      window.api.sources.completeSetup(path)
  },
  data: {
    summary: (): Promise<DataSummaryResult> => window.api.data.summary()
  },
  database: {
    delete: (confirm: string): Promise<DatabaseDeleteResult> => window.api.database.delete(confirm)
  },
  retention: {
    get: (): Promise<RetentionSetting> => window.api.retention.get(),
    preview: (days: number | null): Promise<RetentionPreviewResult> =>
      window.api.retention.preview(days),
    save: (days: number | null, confirm?: string): Promise<RetentionSaveResult> =>
      window.api.retention.save(days, confirm)
  },
  pricing: {
    get: (): Promise<PricingGetResult> => window.api.pricing.get(),
    setRates: (
      modelId: string,
      rates: Partial<PricingTokenRates>
    ): Promise<PricingSetRatesResult> => window.api.pricing.setRates(modelId, rates),
    resetModel: (modelId: string): Promise<{ ok: boolean }> =>
      window.api.pricing.resetModel(modelId),
    resetAll: (): Promise<{ ok: boolean }> => window.api.pricing.resetAll(),
    recalculate: (): Promise<PricingRecalculateResult> => window.api.pricing.recalculate()
  },
  sessions: {
    list: (query: SessionListQuery): Promise<SessionListResult> => window.api.sessions.list(query),
    get: (sessionId: string): Promise<SessionDetailResult> => window.api.sessions.get(sessionId),
    update: (update: LabelUpdate): Promise<SessionUpdateResult> =>
      window.api.sessions.update(update),
    bulkUpdate: (edit: BulkEdit): Promise<BulkUpdateResult> => window.api.sessions.bulkUpdate(edit),
    subagentDescriptions: (sessionId: string): Promise<SubagentDescriptionsResult> =>
      window.api.sessions.subagentDescriptions(sessionId),
    calls: (query: CallQuery): Promise<CallsResult> => window.api.sessions.calls(query),
    turnFigures: (sessionId: string): Promise<TurnFiguresResult> =>
      window.api.sessions.turnFigures(sessionId)
  },
  transcript: {
    turns: (query: TranscriptTurnsQuery): Promise<TranscriptTurnsResult> =>
      window.api.transcript.turns(query),
    turn: (query: TranscriptTurnQuery): Promise<TranscriptTurnResult> =>
      window.api.transcript.turn(query),
    find: (query: TranscriptFindQuery): Promise<TranscriptFindResult> =>
      window.api.transcript.find(query)
  },
  labels: {
    list: (): Promise<LabelsListResult> => window.api.labels.list(),
    add: (request: LabelAdd): Promise<LabelAddResult> => window.api.labels.add(request),
    rename: (request: LabelRename): Promise<LabelRenameResult> => window.api.labels.rename(request),
    delete: (request: LabelDelete): Promise<LabelDeleteResult> => window.api.labels.delete(request)
  },
  leaveGuard: {
    setUnsaved: (unsaved: boolean): Promise<void> => window.api.leaveGuard.setUnsaved(unsaved),
    confirm: (): Promise<void> => window.api.leaveGuard.confirm(),
    onLeaveRequested: (listener: (kind: LeaveKind) => void): (() => void) =>
      window.api.leaveGuard.onLeaveRequested(listener)
  }
}
