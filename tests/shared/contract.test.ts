import { describe, expect, it } from 'vitest'
import {
  DASHBOARD_RANGES,
  IPC_CHANNELS,
  LABEL_KINDS,
  LABEL_LIMITS,
  PING_MAX_LENGTH,
  SESSION_PAGE_SIZE,
  SESSION_SORTS
} from '../../src/shared/ipc-contract'
import * as contract from '../../src/shared/contract'

describe('IPC_CHANNELS', () => {
  const entries = Object.entries(IPC_CHANNELS)

  // The slices are spread into one object, so a repeated key would silently drop a channel.
  it('keeps every channel from every slice', () => {
    expect(entries).toHaveLength(48)
  })

  it('gives every channel its own name', () => {
    const names = entries.map(([, name]) => name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('names channels domain:action', () => {
    for (const [key, name] of entries) {
      expect(name, key).toMatch(/^[a-z]+:[A-Za-z-]+$/)
    }
  })
})

describe('ipc-contract barrel', () => {
  it('re-exports the same values as the contract folder', () => {
    expect(IPC_CHANNELS).toBe(contract.IPC_CHANNELS)
  })

  it('still exports the domain constants', () => {
    expect(PING_MAX_LENGTH).toBe(200)
    expect(DASHBOARD_RANGES).toEqual(['today', '7d', '30d', 'all'])
    expect(SESSION_SORTS).toEqual(['start', 'cost', 'tokens', 'errors', 'rating'])
    expect(SESSION_PAGE_SIZE).toBe(10)
    expect(LABEL_KINDS).toEqual(['project', 'taskType', 'task', 'tag'])
    expect(LABEL_LIMITS).toEqual({ title: 200, name: 120, note: 1000, listItems: 50 })
  })
})
