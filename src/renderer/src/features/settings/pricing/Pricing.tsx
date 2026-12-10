import { useCallback, useEffect, useState } from 'react'
import type {
  DetectedModel,
  PricingGetResult,
  PricingRow
} from '../../../../../shared/ipc-contract'
import { PageHeader } from '../../../components/layout/PageHeader'
import { Banner } from '../../../components/ui/Banner'
import { Button } from '../../../components/ui/Button'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { Panel } from '../../../components/ui/Panel'
import { formatDateTime, formatRelative } from '../../../lib/format'
import { ipc } from '../../../lib/ipc'
import type { ImportRun } from '../../../lib/useImportRun'
import { useConsent } from '../../consent/ConsentProvider'
import { DetectedModels } from './DetectedModels'
import { PriceEditor } from './PriceEditor'
import { PriceTable } from './PriceTable'
import { PricingRules } from './PricingRules'
import { RecalculateBanner } from './RecalculateBanner'

export interface PricingProps {
  run: ImportRun
  /** Changes when a run finishes, so prices and cost state are read again. */
  refreshKey: number
}

type Load = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; data: PricingGetResult }

type Editing = {
  modelId: string
  label: string
  defaults: PricingRow['defaults']
  initial: PricingRow['effective'] | null
}

const RECALC_FAILED = 'Costs could not be recalculated. Nothing was changed. Try again.'

export function Pricing({ run, refreshKey }: PricingProps): React.JSX.Element {
  const { granted } = useConsent()
  const { refresh } = run
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [reload, setReload] = useState(0)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [confirmingAll, setConfirmingAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  // The refreshKey at the moment Recalculate was chosen: a finished run bumps the key, which ends it.
  const [startedKey, setStartedKey] = useState<number | null>(null)
  const starting = startedKey === refreshKey
  const [recalcError, setRecalcError] = useState<string | null>(null)
  const [now] = useState(() => Date.now())

  useEffect(() => {
    let stale = false
    ipc.pricing
      .get()
      .then((data) => {
        if (!stale) setLoad({ kind: 'ready', data })
      })
      .catch(() => {
        if (!stale) setLoad({ kind: 'error' })
      })
    return () => {
      stale = true
    }
  }, [granted, refreshKey, reload])

  useEffect(() => {
    if (granted) refresh()
  }, [granted, refresh])

  const changed = useCallback(() => setReload((n) => n + 1), [])

  const status = run.status
  const running = status?.state === 'running'
  const recalcRunning = running && status?.job === 'recalculate'
  const syncRunning = running && !recalcRunning
  const data = load.kind === 'ready' ? load.data : null
  const progress = recalcRunning
    ? (status?.recalc ?? data?.recalc ?? { sessionsDone: 0, sessionsTotal: 0 })
    : starting
      ? { sessionsDone: 0, sessionsTotal: 0 }
      : null
  const statusFailed = status?.state === 'error' && status.job === 'recalculate'

  async function recalculate(): Promise<void> {
    setRecalcError(null)
    setStartedKey(refreshKey)
    try {
      const r = await ipc.pricing.recalculate()
      if (!r.ok && r.code !== 'not_stale') {
        setRecalcError(RECALC_FAILED)
        setStartedKey(null)
      }
      if (!r.ok && r.code === 'not_stale') {
        setStartedKey(null)
        changed()
      }
      refresh()
    } catch {
      setRecalcError(RECALC_FAILED)
      setStartedKey(null)
    }
  }

  async function resetModel(row: PricingRow): Promise<void> {
    setBusy(true)
    setActionError(null)
    try {
      await ipc.pricing.resetModel(row.modelId)
    } catch {
      setActionError('The price could not be reset. Try again.')
    }
    setBusy(false)
    changed()
  }

  async function resetAll(): Promise<void> {
    setBusy(true)
    setActionError(null)
    try {
      await ipc.pricing.resetAll()
    } catch {
      setActionError('The prices could not be reset. Try again.')
    }
    setBusy(false)
    setConfirmingAll(false)
    changed()
  }

  function editRow(r: PricingRow): void {
    setEditing({ modelId: r.modelId, label: r.label, defaults: r.defaults, initial: r.effective })
  }

  function setPrice(m: DetectedModel): void {
    const fb = data?.models.find((x) => x.modelId === m.fallbackModelId)
    setEditing({
      modelId: m.modelId,
      label: m.modelId,
      defaults: null,
      initial: fb?.effective ?? null
    })
  }

  const anyCustom = data?.models.some((m) => m.custom && Object.keys(m.custom).length > 0) ?? false
  const stale = data?.costState === 'stale'

  return (
    <>
      <PageHeader
        title="Pricing"
        description="The prices Cognivo uses to estimate what your usage would cost."
      />
      <p className="m-0 max-w-(--measure) text-sm text-ink-muted">
        All figures are estimates at API list prices. Pro and Max subscribers do not pay these
        amounts.
        {data?.asOf ? (
          <>
            {' '}
            Default prices are as of {data.asOf}
            {data.sourceUrl ? (
              <>
                . Source: <span className="wrap-anywhere">{data.sourceUrl}</span>
              </>
            ) : null}
            .
          </>
        ) : null}
      </p>
      {load.kind === 'error' || data?.loadError ? (
        <Banner tone="error" action={<Button onClick={changed}>Try again</Button>}>
          Prices could not be loaded
        </Banner>
      ) : null}
      {stale ? (
        <RecalculateBanner
          granted={granted}
          syncRunning={syncRunning}
          progress={progress}
          error={recalcError ?? (statusFailed ? RECALC_FAILED : null)}
          onRecalculate={() => void recalculate()}
        />
      ) : data?.lastRecalculatedAt ? (
        <p role="status" className="m-0 text-sm text-ink-muted">
          Costs recalculated{' '}
          <span title={formatDateTime(data.lastRecalculatedAt)}>
            {formatRelative(data.lastRecalculatedAt, now)}
          </span>
        </p>
      ) : null}
      {actionError ? <Banner tone="error">{actionError}</Banner> : null}
      {load.kind === 'loading' ? (
        <p className="m-0 text-sm text-ink-muted">Loading prices…</p>
      ) : null}
      {data && !data.loadError ? (
        <Panel
          title="Claude"
          aside={
            <Button disabled={!anyCustom || busy} onClick={() => setConfirmingAll(true)}>
              Reset all prices
            </Button>
          }
        >
          <p className="mb-3 text-sm text-ink-muted">
            Prices are for Claude today. Other AI providers are planned. Rates are in US dollars per
            million tokens (MTok). Changes apply to costs only after you recalculate.
          </p>
          <PriceTable
            rows={data.models}
            busyModelId={busy ? '*' : null}
            onEdit={editRow}
            onReset={(r) => void resetModel(r)}
          />
          {granted && data.detected ? (
            <DetectedModels detected={data.detected} models={data.models} onSetPrice={setPrice} />
          ) : null}
          {data.rules ? <PricingRules rules={data.rules} models={data.models} /> : null}
        </Panel>
      ) : null}
      {editing ? (
        <PriceEditor
          {...editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            changed()
          }}
        />
      ) : null}
      {confirmingAll ? (
        <ConfirmDialog
          title="Reset all prices?"
          confirmLabel="Reset all prices"
          destructive
          busy={busy}
          onConfirm={() => void resetAll()}
          onCancel={() => setConfirmingAll(false)}
        >
          <p>
            Reset all prices to the defaults? Your custom prices will be removed. Costs change after
            you recalculate.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  )
}
