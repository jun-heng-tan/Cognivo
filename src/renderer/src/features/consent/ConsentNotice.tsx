import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { useConsent } from '../../app/providers/ConsentProvider'

const COPY = {
  not_granted: [
    'Consent has not been granted yet.',
    'Cognivo is not reading your Claude history. Grant consent to start syncing.'
  ],
  revoked: [
    'Consent was revoked.',
    'Your stored data and settings are kept, but hidden until you grant consent again. Syncing is stopped.'
  ],
  outdated: [
    'The consent policy has changed.',
    'Review what is read and stored, then consent again. Until then, Cognivo is treated as not granted.'
  ]
} as const

export interface ConsentNoticeProps {
  /** Adds "Open Data & privacy for more information", a link. Needs `onOpenDataPrivacy`. */
  showMoreInfo?: boolean
  onOpenDataPrivacy?: () => void
}

/**
 * The one banner for "consent is not granted", shared by every page. Hidden when granted.
 * Turn `showMoreInfo` off on the Data & privacy page itself.
 */
export function ConsentNotice({
  showMoreInfo = false,
  onOpenDataPrivacy
}: ConsentNoticeProps): React.JSX.Element | null {
  const { state, requestGrant } = useConsent()
  if (!state || state.status === 'granted') return null
  const [lead, rest] = COPY[state.status]
  return (
    <Banner
      tone="info"
      action={
        <Button variant="primary" onClick={requestGrant} data-testid="consent-notice-grant">
          {state.status === 'revoked' ? 'Re-grant consent' : 'Grant consent'}
        </Button>
      }
    >
      <strong>{lead}</strong> {rest}
      {showMoreInfo && onOpenDataPrivacy ? (
        <>
          {' '}
          <button
            type="button"
            className="cursor-pointer p-0 text-accent-strong underline"
            onClick={onOpenDataPrivacy}
          >
            Open Data &amp; privacy
          </button>{' '}
          for more information.
        </>
      ) : null}
    </Banner>
  )
}
