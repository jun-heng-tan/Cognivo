import { NotAvailableYet } from '@renderer/components/ui/NotAvailableYet'

/** Panels in the design whose data source does not exist yet. */
export function HealthPlaceholders(): React.JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-4 max-[901px]:grid-cols-1">
      <NotAvailableYet title="Spend by session health">
        Session health needs signals such as errors and interruptions to be scored per session. That
        is not calculated in this version.
      </NotAvailableYet>
      <NotAvailableYet title="Good vs Poor (your ratings)">
        This compares spend on sessions you rated Good with those you rated Poor. Rating sessions is
        not available in this version.
      </NotAvailableYet>
    </div>
  )
}

export function UsageWindowPlaceholder(): React.JSX.Element {
  return (
    <NotAvailableYet title="Your current usage window">
      Your current usage window is not available yet. It needs your plan limits, which are not read
      in this version.
    </NotAvailableYet>
  )
}
