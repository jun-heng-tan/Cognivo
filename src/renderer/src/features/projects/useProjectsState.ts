import { useCallback, useMemo, useState } from 'react'
import type { DataTableSort, SortDirection } from '../../components/ui/DataTable'

export const PROJECT_SORT_KEYS = [
  'name',
  'cost',
  'change',
  'tokens',
  'sessions',
  'activeDays',
  'lastActivity',
  'rating'
] as const

export type ProjectSortKey = (typeof PROJECT_SORT_KEYS)[number]

export interface ProjectSort {
  key: ProjectSortKey
  direction: SortDirection
}

export const DEFAULT_PROJECT_SORT: ProjectSort = { key: 'cost', direction: 'descending' }

/** The project detail's tabs (PD16). */
export const PROJECT_DETAIL_TABS = ['overview', 'breakdowns', 'sessions', 'tooling'] as const
export type ProjectDetailTab = (typeof PROJECT_DETAIL_TABS)[number]

export function isProjectSortKey(key: string): key is ProjectSortKey {
  return (PROJECT_SORT_KEYS as readonly string[]).includes(key)
}

export interface ProjectsStore {
  sort: ProjectSort
  search: string
  /** The project whose detail is open, by name (PD7); null shows the list. */
  openProject: string | null
  /** Takes the table's sort; an unknown column is ignored. */
  setSort: (sort: DataTableSort) => void
  setSearch: (search: string) => void
  openProjectByName: (name: string) => void
  closeProject: () => void
  /** Kept when opening another project and when leaving the page, as in Sessions. */
  detailTab: ProjectDetailTab
  setDetailTab: (tab: ProjectDetailTab) => void
}

/**
 * The Projects list and detail state. Owned by the shell so sort, search and the open project survive
 * leaving the page and coming back (PD16). In memory only; the range is the shell's shared range.
 */
export function useProjectsState(): ProjectsStore {
  const [sort, setSortState] = useState<ProjectSort>(DEFAULT_PROJECT_SORT)
  const [search, setSearch] = useState('')
  const [openProject, setOpenProject] = useState<string | null>(null)
  const [detailTab, setDetailTab] = useState<ProjectDetailTab>('overview')
  const setSort = useCallback((s: DataTableSort) => {
    const key = s.key
    if (isProjectSortKey(key)) setSortState({ key, direction: s.direction })
  }, [])
  const openProjectByName = useCallback((name: string) => setOpenProject(name), [])
  const closeProject = useCallback(() => setOpenProject(null), [])
  return useMemo(
    () => ({
      sort,
      search,
      openProject,
      setSort,
      setSearch,
      openProjectByName,
      closeProject,
      detailTab,
      setDetailTab
    }),
    [sort, search, openProject, setSort, openProjectByName, closeProject, detailTab]
  )
}
