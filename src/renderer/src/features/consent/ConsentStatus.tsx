import type { ConsentState } from '../../../../shared/ipc-contract'
import { formatDate } from '../../lib/format'
import { CONSENT_TABLE } from './ConsentDetails'

const STATE_LABEL = {
  not_granted: 'Not granted',
  granted: 'Granted',
  revoked: 'Revoked',
  outdated: 'Outdated'
} as const

/** Current consent state, grant date and policy version, as a table styled like ConsentDetails. */
export function ConsentStatus({ state }: { state: ConsentState }): React.JSX.Element {
  return (
    <table className={CONSENT_TABLE}>
      <tbody>
        <tr>
          <th scope="row">State</th>
          <td>{STATE_LABEL[state.status]}</td>
        </tr>
        <tr>
          <th scope="row">Granted on</th>
          <td>{state.grantedAt ? formatDate(state.grantedAt) : 'Never'}</td>
        </tr>
        <tr>
          <th scope="row">Policy version</th>
          <td>
            {state.status === 'not_granted' ? 'None' : state.policyVersion}
            {state.status === 'outdated' ? ` (current: ${state.currentPolicyVersion})` : ''}
          </td>
        </tr>
      </tbody>
    </table>
  )
}
