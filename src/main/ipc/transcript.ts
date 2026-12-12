import { IPC_CHANNELS } from '@shared/ipc-contract'
import {
  findInSession,
  getTurn,
  getTurns,
  type TranscriptDeps
} from '@main/domains/transcript/operations'
import type { Handle } from './guard'

export function registerTranscriptHandlers(handle: Handle, deps: TranscriptDeps): void {
  handle(IPC_CHANNELS.transcriptTurns, { db: true }, (input: unknown) => getTurns(input, deps))
  handle(IPC_CHANNELS.transcriptTurn, { db: true }, (input: unknown) => getTurn(input, deps))
  handle(IPC_CHANNELS.transcriptFind, { db: true }, (input: unknown) => findInSession(input, deps))
}
