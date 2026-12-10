import type { ReactNode } from 'react'

export interface NavItem {
  id: string
  label: string
}

export interface NavGroup {
  id: string
  label: string
  items: readonly NavItem[]
}

export interface SidebarProps {
  brand: string
  /** The app decides which groups and items exist; this component draws what it is given. */
  groups: readonly NavGroup[]
  currentId: string
  onNavigate: (id: string) => void
  /** For example "Runs only on this computer. Last read 2 min ago." */
  footer?: ReactNode
}

export function Sidebar({
  brand,
  groups,
  currentId,
  onNavigate,
  footer
}: SidebarProps): React.JSX.Element {
  return (
    <nav
      className="flex flex-col overflow-y-auto bg-rail px-3 py-5 text-rail-ink narrow:sticky narrow:top-0 narrow:h-screen"
      aria-label="Main"
    >
      <p className="m-0 px-2.5 pt-0 pb-3 text-[1.0625rem] font-bold text-rail-brand">{brand}</p>
      {groups.map((group) => (
        <div key={group.id}>
          <p
            className="m-0 px-2.5 pt-3 pb-2 text-2xs tracking-[0.06em] text-rail-label uppercase"
            id={`nav-${group.id}`}
          >
            {group.label}
          </p>
          <ul className="m-0 list-none p-0" aria-labelledby={`nav-${group.id}`}>
            {group.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="block w-full cursor-pointer rounded-control px-2.5 py-2 text-left not-aria-[current=page]:hover:bg-rail-hover aria-[current=page]:bg-rail-current aria-[current=page]:font-semibold aria-[current=page]:text-rail-brand"
                  aria-current={item.id === currentId ? 'page' : undefined}
                  onClick={() => onNavigate(item.id)}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {footer ? <p className="mt-4 mb-0 p-2.5 text-xs text-rail-label">{footer}</p> : null}
    </nav>
  )
}
