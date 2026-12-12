import type { NavGroup } from '../components/layout/Sidebar'

export type Route =
  | 'overview'
  | 'sessions'
  | 'projects'
  | 'labels'
  | 'data-privacy'
  | 'sources-sync'
  | 'pricing'
  | 'diagnostics'

/** The sidebar is config-driven: only pages that exist are listed. */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'see',
    label: 'See',
    items: [
      { id: 'overview', label: 'Overview' },
      { id: 'sessions', label: 'Sessions' },
      { id: 'projects', label: 'Projects' }
    ]
  },
  {
    id: 'setup',
    label: 'Setup & control',
    items: [
      { id: 'labels', label: 'Labels' },
      { id: 'data-privacy', label: 'Data & privacy' },
      { id: 'sources-sync', label: 'Sources & sync' },
      { id: 'pricing', label: 'Pricing' },
      { id: 'diagnostics', label: 'Diagnostics' }
    ]
  }
]

export const DEFAULT_ROUTE: Route = 'overview'

export function isRoute(id: string): id is Route {
  return NAV_GROUPS.some((g) => g.items.some((i) => i.id === id))
}
