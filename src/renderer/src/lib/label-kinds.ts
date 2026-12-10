import type { LabelKind, LabelOption } from '../../../shared/ipc-contract'
import type { NameOption } from '../components/ui/name-menu'
import { formatCount } from './format'

export const KIND_TEXT: Record<LabelKind, { one: string; plural: string }> = {
  project: { one: 'project', plural: 'Projects' },
  taskType: { one: 'task type', plural: 'Task types' },
  task: { one: 'task', plural: 'Tasks' },
  tag: { one: 'tag', plural: 'Tags' }
}

export const sessionsText = (n: number): string =>
  `${formatCount(n)} ${n === 1 ? 'session' : 'sessions'}`

export const toOptions = (list: readonly LabelOption[]): NameOption[] =>
  list.map((o) => ({ name: o.name, detail: sessionsText(o.sessions) }))
