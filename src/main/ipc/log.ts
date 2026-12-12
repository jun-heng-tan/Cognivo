import { LOG_WRITE_MAX_FIELDS, logWriteSchema } from '@shared/contract/log.schema'
import type { ScopedLogger } from '@main/logging/logger'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { parseInput, type Handle } from './guard'

export { LOG_WRITE_MAX_FIELDS }

/**
 * Validates an untrusted renderer log request and writes it under area 'renderer'.
 * Returns false when the whole request is rejected (bad level/event, too many fields).
 * Individual invalid fields (free text, long strings, non-finite numbers, other types) are dropped.
 */
export function handleLogWrite(input: unknown, log: ScopedLogger): boolean {
  const request = parseInput(logWriteSchema, input)
  if (request === null) return false
  log[request.level](request.event, request.fields ?? {})
  return true
}

export function registerLogHandler(handle: Handle, rendererLog: ScopedLogger): void {
  handle(IPC_CHANNELS.logWrite, { db: false }, (input: unknown) => {
    handleLogWrite(input, rendererLog)
  })
}
