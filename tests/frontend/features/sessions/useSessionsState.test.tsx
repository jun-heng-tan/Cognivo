import { act, renderHook } from '@testing-library/react'
import { NO_TURN_FILTERS } from '@shared/turn-filter'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SESSIONS_QUERY,
  NO_CALL_FILTERS,
  followLabelChange,
  useSessionsState
} from '@renderer/features/sessions/useSessionsState'

const Q = { ...DEFAULT_SESSIONS_QUERY, page: 3, tags: ['auth', 'docs'], taskTypes: ['Bug fix'] }

it('a filter follows a rename, ignoring case, and starts at page 1', () => {
  expect(followLabelChange(Q, 'tag', 'AUTH', 'login')).toEqual({
    ...Q,
    page: 1,
    tags: ['login', 'docs']
  })
})

it('a filter on a deleted name is removed', () => {
  expect(followLabelChange(Q, 'taskType', 'Bug fix', null)).toEqual({
    ...Q,
    page: 1,
    taskTypes: []
  })
})

it('leaves the query alone when no filter uses the name in that kind', () => {
  expect(followLabelChange(Q, 'task', 'auth', 'x')).toBe(Q)
})

describe('Calls view state', () => {
  it('showCalls sets the tab, view and filters together and clears the tool list', () => {
    const { result } = renderHook(() => useSessionsState())
    act(() =>
      result.current.setCallFilters({ ...NO_CALL_FILTERS, tools: ['Bash'], rejected: true })
    )
    act(() => result.current.showCalls({ errors: true }))
    expect(result.current.detailTab).toBe('turns')
    expect(result.current.turnsView).toBe('calls')
    expect(result.current.callFilters).toEqual({ ...NO_CALL_FILTERS, errors: true })
  })

  it('keeps the view, filters and sort across closing and opening sessions', () => {
    const { result } = renderHook(() => useSessionsState())
    act(() => result.current.openSession('a'))
    act(() => result.current.showCalls({ subagents: true }))
    act(() => result.current.setCallSort({ by: 'cost', dir: 'desc' }))
    act(() => result.current.closeSession())
    act(() => result.current.openSession('b'))
    expect(result.current.turnsView).toBe('calls')
    expect(result.current.callFilters.subagents).toBe(true)
    expect(result.current.callSort).toEqual({ by: 'cost', dir: 'desc' })
  })
})

describe('Turns view state', () => {
  it('keeps the turn filters across closing and opening sessions', () => {
    const { result } = renderHook(() => useSessionsState())
    expect(result.current.turnFilters).toEqual(NO_TURN_FILTERS)
    act(() => result.current.openSession('a'))
    act(() => result.current.setTurnFilters({ ...NO_TURN_FILTERS, errors: true, tools: ['Bash'] }))
    act(() => result.current.closeSession())
    act(() => result.current.openSession('b'))
    expect(result.current.turnFilters).toEqual({
      ...NO_TURN_FILTERS,
      errors: true,
      tools: ['Bash']
    })
  })
})
