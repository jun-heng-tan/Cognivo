import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type Api, type LeaveKind } from '@shared/ipc-contract'

const api: Api = {
  ping: (request) => ipcRenderer.invoke(IPC_CHANNELS.ping, request),
  quit: () => ipcRenderer.invoke(IPC_CHANNELS.appQuit),
  consent: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.consentGet),
    grant: () => ipcRenderer.invoke(IPC_CHANNELS.consentGrant),
    revoke: () => ipcRenderer.invoke(IPC_CHANNELS.consentRevoke)
  },
  import: {
    status: () => ipcRenderer.invoke(IPC_CHANNELS.importStatus),
    start: () => ipcRenderer.invoke(IPC_CHANNELS.importStart)
  },
  log: {
    write: (request) => ipcRenderer.invoke(IPC_CHANNELS.logWrite, request)
  },
  dashboard: {
    get: (request) => ipcRenderer.invoke(IPC_CHANNELS.dashboardGet, request)
  },
  projects: {
    list: (request) => ipcRenderer.invoke(IPC_CHANNELS.projectsList, request),
    detail: (request) => ipcRenderer.invoke(IPC_CHANNELS.projectsDetail, request),
    export: (request) => ipcRenderer.invoke(IPC_CHANNELS.projectsExport, request)
  },
  boot: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.appBoot)
  },
  diagnostics: {
    info: () => ipcRenderer.invoke(IPC_CHANNELS.diagnosticsInfo),
    reveal: () => ipcRenderer.invoke(IPC_CHANNELS.diagnosticsReveal)
  },
  recovery: {
    reset: () => ipcRenderer.invoke(IPC_CHANNELS.recoveryReset),
    quit: () => ipcRenderer.invoke(IPC_CHANNELS.recoveryQuit)
  },
  sources: {
    default: () => ipcRenderer.invoke(IPC_CHANNELS.sourcesDefault),
    list: () => ipcRenderer.invoke(IPC_CHANNELS.sourcesList),
    browse: () => ipcRenderer.invoke(IPC_CHANNELS.sourcesBrowse),
    add: (path) => ipcRenderer.invoke(IPC_CHANNELS.sourcesAdd, { path }),
    remove: (id) => ipcRenderer.invoke(IPC_CHANNELS.sourcesRemove, { id }),
    completeSetup: (path) => ipcRenderer.invoke(IPC_CHANNELS.sourcesCompleteSetup, { path })
  },
  data: {
    summary: () => ipcRenderer.invoke(IPC_CHANNELS.dataSummary)
  },
  database: {
    delete: (confirm) => ipcRenderer.invoke(IPC_CHANNELS.databaseDelete, { confirm })
  },
  retention: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.retentionGet),
    preview: (days) => ipcRenderer.invoke(IPC_CHANNELS.retentionPreview, { days }),
    save: (days, confirm) => ipcRenderer.invoke(IPC_CHANNELS.retentionSave, { days, confirm })
  },
  pricing: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.pricingGet),
    setRates: (modelId, rates) =>
      ipcRenderer.invoke(IPC_CHANNELS.pricingSetRates, { modelId, rates }),
    resetModel: (modelId) => ipcRenderer.invoke(IPC_CHANNELS.pricingResetModel, { modelId }),
    resetAll: () => ipcRenderer.invoke(IPC_CHANNELS.pricingResetAll),
    recalculate: () => ipcRenderer.invoke(IPC_CHANNELS.pricingRecalculate)
  },
  sessions: {
    list: (query) => ipcRenderer.invoke(IPC_CHANNELS.sessionsList, query),
    get: (sessionId) => ipcRenderer.invoke(IPC_CHANNELS.sessionsGet, sessionId),
    update: (update) => ipcRenderer.invoke(IPC_CHANNELS.sessionsUpdate, update),
    bulkUpdate: (edit) => ipcRenderer.invoke(IPC_CHANNELS.sessionsBulkUpdate, edit),
    subagentDescriptions: (sessionId) =>
      ipcRenderer.invoke(IPC_CHANNELS.sessionsSubagentDescriptions, sessionId),
    calls: (query) => ipcRenderer.invoke(IPC_CHANNELS.sessionsCalls, query),
    turnFigures: (sessionId) => ipcRenderer.invoke(IPC_CHANNELS.sessionsTurnFigures, sessionId)
  },
  transcript: {
    turns: (query) => ipcRenderer.invoke(IPC_CHANNELS.transcriptTurns, query),
    turn: (query) => ipcRenderer.invoke(IPC_CHANNELS.transcriptTurn, query),
    find: (query) => ipcRenderer.invoke(IPC_CHANNELS.transcriptFind, query)
  },
  labels: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.labelsList),
    add: (request) => ipcRenderer.invoke(IPC_CHANNELS.labelsAdd, request),
    rename: (request) => ipcRenderer.invoke(IPC_CHANNELS.labelsRename, request),
    delete: (request) => ipcRenderer.invoke(IPC_CHANNELS.labelsDelete, request)
  },
  leaveGuard: {
    setUnsaved: (unsaved) => ipcRenderer.invoke(IPC_CHANNELS.appSetUnsaved, unsaved),
    confirm: () => ipcRenderer.invoke(IPC_CHANNELS.appLeaveConfirmed),
    onLeaveRequested: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, kind: LeaveKind): void => listener(kind)
      ipcRenderer.on(IPC_CHANNELS.appLeaveRequested, handler)
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.appLeaveRequested, handler)
      }
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
