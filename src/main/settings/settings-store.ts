import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { code, isCode, type SafeString } from '../../shared/log-types'
import type { ConsentState } from '../../shared/ipc-contract'
import type { ScopedLogger } from '../logging/logger'
import { normalizeModelId } from '../../shared/model-id'
import { sanitizeOverrides, type PricingOverrides, type TokenRates } from '../../shared/pricing'
import { loadBundledPriceList } from '../pricing'

/** Bump when the consent wording changes so users are asked again. */
export const CONSENT_POLICY_VERSION = 1

export type StoredConsentStatus = 'not_granted' | 'granted' | 'revoked'

export interface ConsentSettings {
  status: StoredConsentStatus
  grantedAt: string | null
  policyVersion: number
}

export type SourceStatusSetting = 'found' | 'no_history' | 'not_found'

export interface SourceSetting {
  id: string
  path: string
  lastSyncedAt: string | null
  /** Recorded once when the source is confirmed; absent on sources saved before it existed. */
  status?: SourceStatusSetting
  sessionFiles?: number
}

export interface RetentionSettings {
  /** null = keep forever (default). */
  days: number | null
}

export interface PricingSettings {
  /** Custom token rates by normalised model id, valid entries only (Derived_Cost_Spec). */
  overrides: PricingOverrides
  /** Hash of the effective prices last applied to the whole database; null = never. */
  appliedHash: string | null
  lastRecalculatedAt: string | null
}

export interface Settings {
  schemaVersion: 1
  consent: ConsentSettings
  sources: SourceSetting[]
  /** Drives the "Sync now to apply" prompt. */
  sourcesChangedSinceSync: boolean
  retention: RetentionSettings
  pricing: PricingSettings
  /** ISO time of the last completed import. */
  lastSyncedAt?: string
}

export interface SettingsStore {
  getLastSyncedAt: () => string | null
  setLastSyncedAt: (iso: string) => void
  read: () => Settings
  /** Derived 4-state: 'outdated' = granted under an older policy version. */
  getConsentState: () => ConsentState
  grantConsent: (now?: Date) => ConsentState
  /** Sets status 'revoked'; keeps sources, retention and imported data. */
  revokeConsent: () => ConsentState
  getSources: () => SourceSetting[]
  setSources: (sources: SourceSetting[]) => void
  getSourcesChangedSinceSync: () => boolean
  setSourcesChangedSinceSync: (changed: boolean) => void
  getRetention: () => RetentionSettings
  setRetention: (retention: RetentionSettings) => void
  getPricingSettings: () => PricingSettings
  /** Replaces the custom rates of one model (every stored key that normalises to it). */
  setOverride: (modelId: string, rates: Partial<TokenRates>) => void
  /** Removes every stored key that normalises to the model, valid or not. */
  removeOverride: (modelId: string) => void
  /** Removes every custom rate. */
  clearOverrides: () => void
  setAppliedHash: (hash: string, recalculatedAtIso?: string) => void
  clearAppliedHash: () => void
}

export function getSettingsPath(userDataDir: string): string {
  return join(userDataDir, 'settings.json')
}

function codeOf(c: unknown): SafeString {
  return code(typeof c === 'string' && isCode(c) ? c : 'unknown')
}

function defaults(): Settings {
  return {
    schemaVersion: 1,
    consent: { status: 'not_granted', grantedAt: null, policyVersion: CONSENT_POLICY_VERSION },
    sources: [],
    sourcesChangedSinceSync: false,
    retention: { days: null },
    pricing: { overrides: {}, appliedHash: null, lastRecalculatedAt: null }
  }
}

const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

function validRetentionDays(d: unknown): d is number | null {
  return d === null || (typeof d === 'number' && Number.isInteger(d) && d > 0)
}

function parseConsent(c: unknown): ConsentSettings | null {
  if (!isRecord(c)) return null
  const { status, grantedAt, policyVersion } = c
  if (status !== 'not_granted' && status !== 'granted' && status !== 'revoked') return null
  if (typeof policyVersion !== 'number' || !Number.isFinite(policyVersion)) return null
  return { status, grantedAt: isIso(grantedAt) ? grantedAt : null, policyVersion }
}

function parseSources(v: unknown): SourceSetting[] {
  if (!Array.isArray(v)) return []
  const out: SourceSetting[] = []
  for (const item of v) {
    if (!isRecord(item)) continue
    const { id, path, lastSyncedAt, status, sessionFiles } = item
    if (typeof id !== 'string' || id === '' || typeof path !== 'string' || path === '') continue
    const known =
      (status === 'found' || status === 'no_history' || status === 'not_found') &&
      typeof sessionFiles === 'number' &&
      Number.isInteger(sessionFiles) &&
      sessionFiles >= 0
    out.push({
      id,
      path,
      lastSyncedAt: isIso(lastSyncedAt) ? lastSyncedAt : null,
      ...(known ? { status, sessionFiles } : {})
    })
  }
  return out
}

/** Invalid override fields are dropped (reported through `onDropped`); never fatal. */
function parsePricing(
  v: unknown,
  onDropped?: (dropped: { modelId: string; reason: string }[]) => void
): PricingSettings {
  const base = defaults().pricing
  if (!isRecord(v)) return base
  const loaded = loadBundledPriceList()
  let overrides: PricingOverrides = {}
  if (loaded.ok) {
    const r = sanitizeOverrides(v.overrides, loaded.list)
    overrides = r.overrides
    if (r.dropped.length > 0) onDropped?.(r.dropped)
  }
  return {
    overrides,
    appliedHash: typeof v.appliedHash === 'string' && v.appliedHash !== '' ? v.appliedHash : null,
    lastRecalculatedAt: isIso(v.lastRecalculatedAt) ? v.lastRecalculatedAt : null
  }
}

/** Unreadable, or the old shape (consent.granted, no consent.status): defaults, no upgrade. */
function parse(raw: string, onDropped?: Parameters<typeof parsePricing>[1]): Settings {
  const base = defaults()
  try {
    const data: unknown = JSON.parse(raw)
    if (!isRecord(data)) return base
    const consent = parseConsent(data.consent)
    if (!consent) return base
    const retention = isRecord(data.retention) ? data.retention.days : null
    return {
      schemaVersion: 1,
      consent,
      sources: parseSources(data.sources),
      sourcesChangedSinceSync: data.sourcesChangedSinceSync === true,
      retention: { days: validRetentionDays(retention) ? retention : null },
      pricing: parsePricing(data.pricing, onDropped),
      ...(isIso(data.lastSyncedAt) ? { lastSyncedAt: data.lastSyncedAt } : {})
    }
  } catch {
    return base
  }
}

function consentState(c: ConsentSettings): ConsentState {
  const outdated = c.status === 'granted' && c.policyVersion < CONSENT_POLICY_VERSION
  return {
    status: outdated ? 'outdated' : c.status,
    grantedAt: c.grantedAt,
    policyVersion: c.policyVersion,
    currentPolicyVersion: CONSENT_POLICY_VERSION
  }
}

export function createSettingsStore(filePath: string, log?: ScopedLogger): SettingsStore {
  // read() runs often: log each distinct set of dropped overrides once.
  const logged = new Set<string>()
  const onDropped = (dropped: { modelId: string; reason: string }[]): void => {
    const sig = JSON.stringify(dropped)
    if (logged.has(sig)) return
    logged.add(sig)
    log?.warn('pricing.override_invalid', { dropped: dropped.length })
  }
  const read = (): Settings => {
    try {
      return parse(readFileSync(filePath, 'utf8'), onDropped)
    } catch (err) {
      const c = (err as { code?: unknown } | null)?.code
      if (c !== 'ENOENT') {
        log?.warn('settings.read_failed', { reason: codeOf(c) })
      }
      return defaults()
    }
  }
  const write = (settings: Settings): void => {
    const tmp = `${filePath}.${process.pid}.tmp`
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8')
      renameSync(tmp, filePath)
    } catch (err) {
      rmSync(tmp, { force: true })
      throw err
    }
  }
  // pricing.overrides exactly as stored. read() returns a sanitised view; writing that view back would
  // delete entries it ignores (an invalid rate, a model gone from the bundle, everything when the
  // bundle fails to load). Custom prices change only through the override setters below.
  const rawOverrides = (): Record<string, unknown> => {
    try {
      const data: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
      const o = isRecord(data) && isRecord(data.pricing) ? data.pricing.overrides : null
      return isRecord(o) && !Array.isArray(o) ? { ...o } : {}
    } catch {
      return {}
    }
  }
  const update = (
    patch: Partial<Settings>,
    overrides: Record<string, unknown> = rawOverrides()
  ): Settings => {
    const next: Settings = { ...read(), ...patch, schemaVersion: 1 }
    write({ ...next, pricing: { ...next.pricing, overrides: overrides as PricingOverrides } })
    return next
  }
  /** Raw overrides without any key that normalises to `modelId`. */
  const rawWithout = (modelId: string): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(rawOverrides()).filter(([k]) => normalizeModelId(k) !== modelId)
    )
  return {
    read,
    getConsentState: () => consentState(read().consent),
    getLastSyncedAt: () => read().lastSyncedAt ?? null,
    setLastSyncedAt: (iso) => {
      update({ lastSyncedAt: iso })
    },
    grantConsent: (now = new Date()) =>
      consentState(
        update({
          consent: {
            status: 'granted',
            grantedAt: now.toISOString(),
            policyVersion: CONSENT_POLICY_VERSION
          }
        }).consent
      ),
    revokeConsent: () =>
      consentState(
        update({
          consent: { status: 'revoked', grantedAt: null, policyVersion: CONSENT_POLICY_VERSION }
        }).consent
      ),
    getSources: () => read().sources,
    setSources: (sources) => {
      update({ sources: parseSources(sources) })
    },
    getSourcesChangedSinceSync: () => read().sourcesChangedSinceSync,
    setSourcesChangedSinceSync: (changed) => {
      update({ sourcesChangedSinceSync: changed === true })
    },
    getRetention: () => read().retention,
    setRetention: (retention) => {
      if (!validRetentionDays(retention?.days)) throw new RangeError('invalid_retention_days')
      update({ retention: { days: retention.days } })
    },
    getPricingSettings: () => read().pricing,
    setOverride: (modelId, rates) => {
      const id = normalizeModelId(modelId)
      const loaded = loadBundledPriceList()
      // The service validates; this keeps only valid fields in case a caller does not.
      const clean = loaded.ok
        ? sanitizeOverrides({ [id]: rates }, loaded.list).overrides[id]
        : rates
      const raw = rawWithout(id)
      if (clean && Object.keys(clean).length > 0) raw[id] = clean
      update({}, raw)
    },
    removeOverride: (modelId) => {
      update({}, rawWithout(normalizeModelId(modelId)))
    },
    clearOverrides: () => {
      update({}, {})
    },
    setAppliedHash: (hash, recalculatedAtIso) => {
      const cur = read().pricing
      update({
        pricing: {
          ...cur,
          appliedHash: hash,
          lastRecalculatedAt: recalculatedAtIso ?? cur.lastRecalculatedAt
        }
      })
    },
    clearAppliedHash: () => {
      update({ pricing: { ...read().pricing, appliedHash: null } })
    }
  }
}
