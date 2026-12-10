import { describe, expect, it } from 'vitest'
import { handlePing, isTrustedSenderUrl } from '../../../src/main/ipc/ping'
import { PING_MAX_LENGTH } from '../../../src/shared/ipc-contract'

describe('handlePing', () => {
  it('echoes a valid message with the receive time', () => {
    expect(handlePing({ message: 'hi' }, () => 42)).toEqual({ message: 'hi', receivedAt: 42 })
  })
  it.each([null, undefined, 'x', 5, {}, { message: 1 }, { message: null }])(
    'rejects invalid input %j',
    (input) => {
      expect(() => handlePing(input)).toThrow()
    }
  )
  it('rejects an over-long message but accepts the maximum', () => {
    expect(() => handlePing({ message: 'a'.repeat(PING_MAX_LENGTH + 1) })).toThrow()
    expect(() => handlePing({ message: 'a'.repeat(PING_MAX_LENGTH) })).not.toThrow()
  })
})

describe('isTrustedSenderUrl', () => {
  it('trusts file urls when packaged and rejects web urls', () => {
    expect(isTrustedSenderUrl('file:///app/index.html')).toBe(true)
    expect(isTrustedSenderUrl('https://evil.example/')).toBe(false)
  })
  it('trusts only the dev origin in dev', () => {
    expect(isTrustedSenderUrl('http://localhost:5173/', 'http://localhost:5173')).toBe(true)
    expect(isTrustedSenderUrl('http://localhost:9999/', 'http://localhost:5173')).toBe(false)
    expect(isTrustedSenderUrl('garbage')).toBe(false)
  })
})
