import { describe, expect, it } from 'vitest'
import { handleLogWrite } from '../../../src/main/ipc/log'
import type { ScopedLogger } from '../../../src/main/logging/logger'

function fake(): { log: ScopedLogger; calls: [string, string, unknown][] } {
  const calls: [string, string, unknown][] = []
  const rec =
    (l: string) =>
    (event: string, ...rest: unknown[]) => {
      calls.push([l, event, rest[rest.length - 1]])
    }
  return {
    calls,
    log: {
      error: rec('error'),
      warn: rec('warn'),
      info: rec('info'),
      debug: rec('debug')
    } as ScopedLogger
  }
}

describe('handleLogWrite', () => {
  it('logs a valid request at the given level', () => {
    const { log, calls } = fake()
    expect(
      handleLogWrite(
        { level: 'error', event: 'renderer.error', fields: { name: 'TypeError', n: 2, ok: true } },
        log
      )
    ).toBe(true)
    expect(calls).toEqual([['error', 'renderer.error', { name: 'TypeError', n: 2, ok: true }]])
  })

  it('rejects bad level, free-text event, debug level and non-objects', () => {
    const { log, calls } = fake()
    expect(handleLogWrite({ level: 'debug', event: 'x' }, log)).toBe(false)
    expect(handleLogWrite({ level: 'info', event: 'has spaces and text' }, log)).toBe(false)
    expect(handleLogWrite({ level: 'info', event: 'a'.repeat(65) }, log)).toBe(false)
    expect(handleLogWrite('nope', log)).toBe(false)
    expect(handleLogWrite(null, log)).toBe(false)
    expect(calls).toHaveLength(0)
  })

  it('drops free text, long strings, non-finite numbers and other types from fields', () => {
    const { log, calls } = fake()
    handleLogWrite(
      {
        level: 'warn',
        event: 'renderer.x',
        fields: {
          msg: 'hello world this is text',
          long: 'a'.repeat(65),
          inf: Infinity,
          obj: { a: 1 },
          nul: null,
          'bad key': 1,
          good: 3
        }
      },
      log
    )
    expect(calls).toEqual([['warn', 'renderer.x', { good: 3 }]])
  })

  it('rejects more than 8 fields', () => {
    const { log, calls } = fake()
    const fields = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i]))
    expect(handleLogWrite({ level: 'info', event: 'renderer.x', fields }, log)).toBe(false)
    expect(calls).toHaveLength(0)
  })
})
