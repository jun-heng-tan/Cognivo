import type { ReactNode } from 'react'

export interface AppShellProps {
  /** A `<Sidebar>`. */
  sidebar: ReactNode
  children: ReactNode
}

/** The sidebar and the content column, with a skip link before the navigation. */
export function AppShell({ sidebar, children }: AppShellProps): React.JSX.Element {
  return (
    <div className="grid min-h-screen grid-cols-[var(--rail-width)_minmax(0,1fr)] max-narrow:grid-cols-[minmax(0,1fr)]">
      <a
        className="absolute top-2 left-2 z-1 -translate-y-[200%] rounded-control bg-accent px-3 py-2 text-accent-ink focus:translate-y-0"
        href="#main-content"
      >
        Skip to content
      </a>
      {sidebar}
      <main
        id="main-content"
        tabIndex={-1}
        className="max-w-(--content-max) min-w-0 px-8 pt-6 pb-12 focus:outline-none max-narrow:px-(--gutter) max-narrow:pt-5 max-narrow:pb-5"
      >
        {children}
      </main>
    </div>
  )
}
