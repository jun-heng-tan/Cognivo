import { PING_MAX_LENGTH, type PingResponse } from '../../shared/ipc-contract'

/** Pure handler logic: validates untrusted input and builds the reply. */
export function handlePing(input: unknown, now: () => number = Date.now): PingResponse {
  if (typeof input !== 'object' || input === null) {
    throw new Error('Invalid ping request')
  }
  const message = (input as { message?: unknown }).message
  if (typeof message !== 'string') throw new Error('Invalid ping message')
  if (message.length > PING_MAX_LENGTH) throw new Error('Ping message too long')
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
