export const consentChannels = {
  consentGet: 'consent:get',
  consentGrant: 'consent:grant',
  consentRevoke: 'consent:revoke'
} as const

/** 'outdated' = granted under an older policy version; needs re-consent. */
export interface ConsentState {
  status: 'not_granted' | 'granted' | 'revoked' | 'outdated'
  grantedAt: string | null
  policyVersion: number
  currentPolicyVersion: number
}

export interface ConsentApi {
  consent: {
    get: () => Promise<ConsentState>
    grant: () => Promise<ConsentState>
    revoke: () => Promise<ConsentState>
  }
}
