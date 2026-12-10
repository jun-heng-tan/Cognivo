import { describe, expect, it } from 'vitest'
import {
  createdAndPruned,
  namesInSelection,
  reviewLines,
  stagedSummary
} from '@renderer/features/sessions/bulk/review'
import {
  EMPTY_DRAFT,
  stageNames,
  stagedKinds,
  toBulkEdit
} from '@renderer/features/sessions/bulk/useBulkDraft'
import { labelSummary, sessionCard } from '../../../helpers/test-api'

const CARDS = [
  sessionCard({ sessionId: 'a', tags: ['auth', 'bugfix'], task: 'JIRA-1' }),
  sessionCard({ sessionId: 'b', tags: ['auth'], project: 'web' }),
  sessionCard({ sessionId: 'c' })
]

describe('staging', () => {
  it('moves a name to the list it was staged in last, ignoring case', () => {
    let d = stageNames(EMPTY_DRAFT, 'tag', 'remove', ['auth', 'docs'])
    d = stageNames(d, 'tag', 'add', ['AUTH'])
    expect(d.tag).toEqual({ add: ['AUTH'], remove: ['docs'] })
    d = stageNames(d, 'tag', 'remove', ['docs', 'auth'])
    expect(d.tag).toEqual({ add: [], remove: ['docs', 'auth'] })
  })

  it('counts staged fields and sends null for the others', () => {
    const d = { ...stageNames(EMPTY_DRAFT, 'taskType', 'add', ['Bug fix']), project: 'web' }
    expect(stagedKinds(EMPTY_DRAFT)).toEqual([])
    expect(stagedKinds(d)).toEqual(['taskType', 'project'])
    expect(toBulkEdit(['a'], d)).toEqual({
      sessionIds: ['a'],
      tags: { add: [], remove: [] },
      taskTypes: { add: ['Bug fix'], remove: [] },
      task: null,
      project: 'web'
    })
    expect(stagedSummary(d, 'taskType')).toBe('1 to add')
    expect(stagedSummary(d, 'project')).toBe('Set to “web”')
    expect(stagedSummary(d, 'tag')).toBe('No change')
  })
})

describe('review', () => {
  it('lists the names on the selection, most used first', () => {
    expect(namesInSelection(CARDS, 'tag')).toEqual([
      { name: 'auth', count: 2 },
      { name: 'bugfix', count: 1 }
    ])
    expect(namesInSelection(CARDS, 'task')).toEqual([{ name: 'JIRA-1', count: 1 }])
  })

  it('states each change, how many sessions it affects, and which names are new', () => {
    const d = {
      tag: { add: ['Auth', 'fresh'], remove: ['bugfix'] },
      taskType: { add: [], remove: [] },
      task: 'JIRA-2',
      project: 'payments-api'
    }
    expect(reviewLines(d, CARDS, labelSummary())).toEqual([
      {
        kind: 'tag',
        change: 'Add tag “Auth”',
        effect: 'Added to 1 session. 2 already have it.',
        isNew: false
      },
      { kind: 'tag', change: 'Add tag “fresh”', effect: 'Added to 3 sessions.', isNew: true },
      {
        kind: 'tag',
        change: 'Remove tag “bugfix”',
        effect: 'Removed from 1 session.',
        isNew: false
      },
      {
        kind: 'task',
        change: 'Set task to “JIRA-2”',
        effect: '3 sessions change, replacing the task on 1.',
        isNew: true
      },
      {
        kind: 'project',
        change: 'Set project to “payments-api”',
        effect: '1 session changes. 2 already have it.',
        isNew: false
      }
    ])
  })

  it('says when a change has no effect', () => {
    const d = { ...EMPTY_DRAFT, tag: { add: ['auth'], remove: [] } }
    expect(reviewLines(d, CARDS.slice(0, 2), labelSummary())[0]!.effect).toContain('No change')
  })

  it('names what was created and removed', () => {
    expect(createdAndPruned({ sessions: 1, created: [], pruned: [] })).toBeUndefined()
    expect(
      createdAndPruned({
        sessions: 1,
        created: [{ kind: 'tag', name: 'x' }],
        pruned: [{ kind: 'project', name: 'y' }]
      })
    ).toBe('Created tag “x”. Removed unused project “y”.')
  })
})
