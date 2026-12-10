import { describe, expect, it } from 'vitest'
import {
  PROJECT_PROBLEM,
  dirtyKeys,
  draftProblem,
  fromLabels,
  isNewName,
  toUpdate,
  type Draft
} from '@renderer/features/sessions/detail/useLabelDraft'

const saved: Draft = fromLabels({
  title: null,
  project: 'payments-api',
  task: 'JIRA-1',
  taskTypes: ['Bug fix'],
  tags: ['auth', 'bugfix'],
  rating: null,
  note: null
})

describe('label draft', () => {
  it('starts with no edits; null text becomes empty', () => {
    expect(saved.title).toBe('')
    expect(saved.note).toBe('')
    expect(dirtyKeys(saved, saved)).toEqual([])
  })

  it('ignores case and order in lists and whitespace in text', () => {
    const d: Draft = {
      ...saved,
      project: ' payments-api ',
      tags: ['BUGFIX', 'Auth'],
      note: '   ',
      title: '  '
    }
    expect(dirtyKeys(d, saved)).toEqual([])
  })

  it('counts each changed field once, in rail order', () => {
    const d: Draft = {
      ...saved,
      note: 'why',
      rating: 4,
      tags: ['auth'],
      title: 'Mine',
      taskTypes: []
    }
    expect(dirtyKeys(d, saved)).toEqual(['title', 'taskTypes', 'tags', 'rating', 'note'])
  })

  it('blocks Update when the project is empty', () => {
    expect(draftProblem({ ...saved, project: '  ' })).toBe(PROJECT_PROBLEM)
    expect(draftProblem(saved)).toBeNull()
  })

  it('marks names that match no option, ignoring case', () => {
    const options = [{ name: 'auth' }]
    expect(isNewName(options, 'AUTH')).toBe(false)
    expect(isNewName(options, 'urgent')).toBe(true)
    expect(isNewName(options, ' ')).toBe(false)
  })

  it('builds the update with empty text as null', () => {
    expect(
      toUpdate('s1', { ...saved, title: '  My   title ', task: ' ', note: ' ok ', rating: 2 })
    ).toEqual({
      sessionId: 's1',
      title: 'My title',
      project: 'payments-api',
      task: null,
      taskTypes: ['Bug fix'],
      tags: ['auth', 'bugfix'],
      rating: 2,
      note: 'ok'
    })
  })
})
