import { IPC_CHANNELS } from '@shared/ipc-contract'
import {
  addSource,
  browseForSource,
  completeSourceSetup,
  getDefaultSource,
  listSources,
  removeSource,
  type SourcesDeps
} from '@main/domains/sources/operations'
import type { ImportRunner } from '@main/worker/runner'
import type { Handle } from './guard'

export type { SourcesDeps }

export function registerSourcesHandlers(
  handle: Handle,
  deps: SourcesDeps,
  runner: Pick<ImportRunner, 'start'>
): void {
  handle(IPC_CHANNELS.sourcesDefault, { db: false }, () => getDefaultSource(deps))
  handle(IPC_CHANNELS.sourcesList, { db: false }, () => listSources(deps))
  handle(IPC_CHANNELS.sourcesBrowse, { db: false }, () => browseForSource(deps))
  handle(IPC_CHANNELS.sourcesAdd, { db: false }, (input: unknown) => addSource(input, deps))
  handle(IPC_CHANNELS.sourcesRemove, { db: false }, (input: unknown) => removeSource(input, deps))
  handle(IPC_CHANNELS.sourcesCompleteSetup, { db: true }, (input: unknown) =>
    completeSourceSetup(input, deps, runner)
  )
}
