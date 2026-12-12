/** Lengths the label fields accept, after whitespace is collapsed. */
export const LABEL_LIMITS = { title: 200, name: 120, note: 1000, listItems: 50 } as const

export const LABEL_KINDS = ['project', 'taskType', 'task', 'tag'] as const

/** Collapses runs of whitespace and trims. */
export const normalizeName = (s: string): string => s.trim().replace(/\s+/g, ' ')
