export const logChannels = {
  logWrite: 'log:write'
} as const

export interface LogWriteRequest {
  level: 'error' | 'warn' | 'info'
  event: string
  /** Numbers, booleans and short code strings only; anything else is dropped by main. */
  fields?: Record<string, number | boolean | string>
}

export interface LogApi {
  log: {
    write: (request: LogWriteRequest) => Promise<void>
  }
}
