import { useId, useState } from 'react'
import type { PricingTokenRates } from '../../../../../shared/ipc-contract'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { ipc } from '../../../lib/ipc'
import { RATE_FIELDS, serverMessage, validateRate, type RateKey } from './rates'

export interface PriceEditorProps {
  modelId: string
  label: string
  /** Bundled models have defaults; only rates that differ from them are saved. */
  defaults: PricingTokenRates | null
  /** Values the form starts with; null starts empty. */
  initial: PricingTokenRates | null
  onClose: () => void
  /** Called after a successful save or reset. */
  onSaved: () => void
}

type Values = Record<RateKey, string>
type Errors = Partial<Record<RateKey, string>>

export function PriceEditor({
  modelId,
  label,
  defaults,
  initial,
  onClose,
  onSaved
}: PriceEditorProps): React.JSX.Element {
  const formId = useId()
  const [values, setValues] = useState<Values>(() => {
    const v = {} as Values
    for (const f of RATE_FIELDS) v[f.key] = initial ? String(initial[f.key]) : ''
    return v
  })
  const [errors, setErrors] = useState<Errors>({})
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function save(): Promise<void> {
    const found: Errors = {}
    for (const f of RATE_FIELDS) {
      const m = validateRate(f.label, values[f.key])
      if (m) found[f.key] = m
    }
    setErrors(found)
    setFailed(null)
    if (Object.keys(found).length > 0) return

    const rates: Partial<PricingTokenRates> = {}
    for (const f of RATE_FIELDS) {
      const n = Number(values[f.key])
      if (!defaults || n !== defaults[f.key]) rates[f.key] = n
    }
    setBusy(true)
    try {
      if (defaults && Object.keys(rates).length === 0) {
        await ipc.pricing.resetModel(modelId)
      } else {
        const r = await ipc.pricing.setRates(modelId, rates)
        if (!r.ok) {
          const next: Errors = {}
          for (const e of r.errors) {
            const f = RATE_FIELDS.find((x) => x.key === e.field)
            if (f) next[f.key] = serverMessage(e)
          }
          setErrors(next)
          if (Object.keys(next).length === 0) setFailed('The prices could not be saved. Try again.')
          setBusy(false)
          return
        }
      }
      onSaved()
    } catch {
      setFailed('The prices could not be saved. Try again.')
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`Edit prices: ${label}`}
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} disabled={busy}>
            Save
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <p className="m-0 text-sm text-ink-muted">
          <code>{modelId}</code> · US dollars per million tokens.
          {defaults ? '' : ' All five prices are required.'}
        </p>
        {RATE_FIELDS.map((f, i) => {
          const id = `${formId}-${f.key}`
          const err = errors[f.key]
          return (
            <div key={f.key} className="flex flex-col gap-1">
              <label htmlFor={id} className="font-semibold">
                {f.label}
              </label>
              <input
                id={id}
                className="min-h-(--control-height) rounded-control border border-control-border bg-panel px-3 py-2 text-ink tabular-nums"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                value={values[f.key]}
                data-autofocus={i === 0 ? '' : undefined}
                aria-invalid={err ? true : undefined}
                aria-describedby={err ? `${id}-error` : undefined}
                disabled={busy}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              />
              {err ? (
                <p id={`${id}-error`} className="m-0 text-sm text-on-bad-soft">
                  {err}
                </p>
              ) : null}
            </div>
          )
        })}
        {failed ? (
          <p role="alert" className="m-0 text-sm text-on-bad-soft">
            {failed}
          </p>
        ) : null}
      </form>
    </Modal>
  )
}
