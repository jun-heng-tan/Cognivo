import type { ReactNode } from 'react'

export interface BannerProps {
  tone: 'info' | 'caution' | 'error'
  children: ReactNode
  action?: ReactNode
}

const TONE = {
  info: { box: 'border-l-accent bg-accent-soft text-ink', icon: 'text-accent' },
  caution: { box: 'border-l-warn bg-warn-soft text-on-warn-soft', icon: 'text-warn' },
  error: { box: 'border-l-bad bg-bad-soft text-on-bad-soft', icon: 'text-bad' }
} as const

const WORD = { info: 'Note', caution: 'Caution', error: 'Problem' } as const

function Icon({ tone }: { tone: BannerProps['tone'] }): React.JSX.Element {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 2 }
  return (
    <svg
      className={`mt-1 size-[1em] flex-none ${TONE[tone].icon}`}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      {tone === 'info' ? (
        <circle cx="8" cy="8" r="6" {...p} />
      ) : tone === 'caution' ? (
        <path d="M8 2 14.5 14H1.5Z" {...p} />
      ) : (
        <rect x="2" y="2" width="12" height="12" {...p} />
      )}
    </svg>
  )
}

export function Banner({ tone, children, action }: BannerProps): React.JSX.Element {
  return (
    <div
      className={`flex items-start gap-3 rounded-small border-l-3 p-3 text-sm ${TONE[tone].box}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <Icon tone={tone} />
      <p className="m-0 flex-1">
        <strong>{WORD[tone]}.</strong> {children}
      </p>
      {action ? <div className="flex-none">{action}</div> : null}
    </div>
  )
}
