import { pingRequestSchema } from '@shared/contract/app.schema'
import type { PingResponse } from '@shared/ipc-contract'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { parseOrThrow, type Handle } from './guard'

/** Pure handler logic: validates untrusted input and builds the reply. */
export function handlePing(input: unknown, now: () => number = Date.now): PingResponse {
  const { message } = parseOrThrow(pingRequestSchema, input, 'Invalid ping request')
  return { message, receivedAt: now() }
}

/** True when the sender frame URL belongs to the app's own window. */
export function isTrustedSenderUrl(url: string, devOrigin?: string): boolean {
  try {
    const parsed = new URL(url)
    if (devOrigin !== undefined) return parsed.origin === new URL(devOrigin).origin
    return parsed.protocol === 'file:'
  } catch {
    return false
  }
}

export function registerPingHandler(handle: Handle): void {
  handle(IPC_CHANNELS.ping, { db: false }, (input: unknown) => handlePing(input))
}
