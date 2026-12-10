#!/usr/bin/env node
// Structure-only survey of Claude Code session history (read-only).
// Prints record types, key paths with JS types, presence rates, numeric min/max,
// and values ONLY for allow-listed low-cardinality enum fields. It never prints
// content, text, prompts, paths, ids or other free-form strings.
// Usage: node scripts/survey-history.mjs [projectsDir]
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { console } from 'node:console'

const root = process.argv[2] ?? join(homedir(), '.claude', 'projects')

const ENUM_KEYS = new Set([
  'type',
  'subtype',
  'stop_reason',
  'is_error',
  'decision',
  'source',
  'reasonType',
  'reasonCode',
  'effort',
  'entrypoint',
  'version',
  'model',
  'requestedModel',
  'service_tier',
  'speed',
  'isSidechain',
  'interrupted',
  'kind',
  'userType',
  'level',
  'isMeta',
  'permissionMode',
  'mode',
  'hasUnknownModelCost',
  'attributionSkill'
])
const ENUM_CAP = 40
const SAFE_VALUE = /^[A-Za-z0-9_.:\-[\]]{1,50}$/

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

const jsType = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
const incr = (m, k, n = 1) => m.set(k, (m.get(k) ?? 0) + n)
const getMap = (m, k, mk = () => new Map()) => {
  if (!m.has(k)) m.set(k, mk())
  return m.get(k)
}

function segKey(k) {
  if (k.length > 40 || /[\s/\\.]/.test(k)) return '*'
  if (/^claude[-\w.]*$/i.test(k)) return '<model>'
  if (
    /^[a-z]+_[0-9A-Za-z]{12,}$/.test(k) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(k) ||
    /^[0-9a-f]{16,}$/i.test(k)
  )
    return '<id>'
  return k
}

// Collect leaf paths. Does not descend into tool_use.input (arbitrary per tool).
function collect(v, path, cb, depth = 0) {
  const t = jsType(v)
  cb(path, t, v)
  if (depth > 7) return
  if (t === 'array') {
    for (const el of v) collect(el, path + '[]', cb, depth + 1)
  } else if (t === 'object') {
    if (path.endsWith('content[]') && v.type === 'tool_use') {
      for (const [k, val] of Object.entries(v)) {
        if (k === 'input') cb(path + '.input', jsType(val), undefined)
        else collect(val, path + '.' + segKey(k), cb, depth + 1)
      }
      return
    }
    const keys = Object.keys(v)
    if (keys.length > 60) {
      cb(path + '.*', 'many-keys', undefined)
      return
    }
    for (const k of keys) collect(v[k], (path ? path + '.' : '') + segKey(k), cb, depth + 1)
  }
}

const lastSeg = (p) => p.split('.').pop().replace(/\[\]$/, '')
function isEnumPath(p) {
  const s = lastSeg(p)
  if (ENUM_KEYS.has(s)) return true
  return p.endsWith('content[].name') // tool names on tool_use blocks only
}

// ---------- load ----------
const allFiles = walk(root)
const jsonl = allFiles.filter((f) => f.endsWith('.jsonl'))
const metaJson = allFiles.filter((f) => f.endsWith('.json'))
const files = jsonl.map((f) => {
  const rel = f.slice(root.length + 1).split('/')
  const isSub = rel.includes('subagents')
  const raw = readFileSync(f, 'utf8').split('\n').filter(Boolean)
  const recs = []
  let bad = 0
  for (const line of raw) {
    try {
      const r = JSON.parse(line)
      if (r && typeof r === 'object' && !Array.isArray(r)) recs.push(r)
      else bad++
    } catch {
      bad++
    }
  }
  return { f, rel, isSub, recs, bad, depth: rel.length }
})

console.log('# Claude Code history survey (structure only)')
console.log(
  `jsonl files: ${files.length} (main: ${files.filter((x) => !x.isSub).length}, subagent: ${files.filter((x) => x.isSub).length}); other .json files: ${metaJson.length}`
)
console.log(`unparseable lines: ${files.reduce((a, x) => a + x.bad, 0)}`)
console.log(
  `~/.claude/history.jsonl exists: ${existsSync(join(homedir(), '.claude', 'history.jsonl'))}`
)

// ---------- per group stats ----------
const groups = new Map() // group -> {count, paths: Map(path -> {n, types:Map, nums:{min,max}, enums:Map})}
const versionOfFile = new Map()
const groupVersionPaths = new Map() // group -> path -> Set(version)
const groupVersionCount = new Map() // group -> version -> n
const typeCounts = new Map()
const typeCountsByKind = { main: new Map(), sub: new Map() }

for (const file of files) {
  let running = null
  for (const r of file.recs) {
    if (typeof r.version === 'string') {
      running = r.version
      break
    }
  }
  versionOfFile.set(file.f, running)
}

for (const file of files) {
  let ver = versionOfFile.get(file.f) ?? 'unknown'
  for (const r of file.recs) {
    if (typeof r.version === 'string' && SAFE_VALUE.test(r.version)) ver = r.version
    let g = typeof r.type === 'string' && SAFE_VALUE.test(r.type) ? r.type : '(no-type)'
    incr(typeCounts, g)
    incr(file.isSub ? typeCountsByKind.sub : typeCountsByKind.main, g)
    if (typeof r.subtype === 'string' && SAFE_VALUE.test(r.subtype)) g += '/' + r.subtype
    if (
      g.startsWith('attachment') &&
      r.attachment &&
      typeof r.attachment.type === 'string' &&
      SAFE_VALUE.test(r.attachment.type)
    )
      g += '/' + r.attachment.type
    const grp = getMap(groups, g, () => ({ count: 0, paths: new Map() }))
    grp.count++
    incr(getMap(groupVersionCount, g), ver)
    const seen = new Set()
    collect(r, '', (path, t, val) => {
      if (path === '') return
      const ps = getMap(grp.paths, path, () => ({
        n: 0,
        types: new Map(),
        min: Infinity,
        max: -Infinity,
        enums: new Map(),
        over: false
      }))
      if (!seen.has(path)) {
        ps.n++
        seen.add(path)
        getMap(getMap(groupVersionPaths, g), path, () => new Set()).add(ver)
      }
      incr(ps.types, t)
      if (t === 'number') {
        ps.min = Math.min(ps.min, val)
        ps.max = Math.max(ps.max, val)
      } else if (
        isEnumPath(path) &&
        (t === 'string' || t === 'boolean' || t === 'null') &&
        val !== undefined
      ) {
        const label = t === 'string' ? (SAFE_VALUE.test(val) ? val : '<other>') : String(val)
        if (ps.enums.size < ENUM_CAP || ps.enums.has(label)) incr(ps.enums, label)
        else ps.over = true
      }
    })
  }
}

console.log('\n## Record types (all files / main / subagent)')
for (const [t, n] of [...typeCounts].sort((a, b) => b[1] - a[1]))
  console.log(
    `${t}: ${n} / ${typeCountsByKind.main.get(t) ?? 0} / ${typeCountsByKind.sub.get(t) ?? 0}`
  )

console.log('\n## Versions (records per version, per group)')
const verTotals = new Map()
for (const [, m] of groupVersionCount) for (const [v, n] of m) incr(verTotals, v, n)
console.log('total: ' + [...verTotals].map(([v, n]) => `${v}=${n}`).join(', '))
console.log(
  'files per version: ' +
    [...new Set(versionOfFile.values())]
      .map((v) => `${v}=${[...versionOfFile.values()].filter((x) => x === v).length}`)
      .join(', ')
)

console.log(
  '\n## Per-group key paths: path | types(count) | presence% | numeric min..max | enum values'
)
for (const [g, grp] of [...groups].sort((a, b) => b[1].count - a[1].count)) {
  console.log(`\n### ${g} (n=${grp.count})`)
  for (const [p, ps] of [...grp.paths].sort((a, b) => a[0].localeCompare(b[0]))) {
    const types = [...ps.types].map(([t, n]) => `${t}${ps.types.size > 1 ? ':' + n : ''}`).join('|')
    let line = `${p} | ${types} | ${Math.round((100 * ps.n) / grp.count)}%`
    if (ps.min !== Infinity) line += ` | ${ps.min}..${ps.max}`
    if (ps.enums.size)
      line += ` | {${[...ps.enums]
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${k}:${n}`)
        .join(', ')}${ps.over ? ', ...more' : ''}}`
    console.log(line)
  }
}

console.log(
  '\n## Version differences: paths absent in some versions (per group, only if >1 version has the group)'
)
for (const [g, vm] of groupVersionCount) {
  if (vm.size < 2) continue
  const vers = [...vm.keys()]
  const out = []
  for (const [p, vs] of groupVersionPaths.get(g))
    if (vs.size < vers.length) out.push(`${p} [in ${[...vs].join(',')}]`)
  console.log(
    `${g}: versions ${vers.join(',')}; differing paths: ${out.length ? out.join('; ') : 'none'}`
  )
}

// ---------- targeted checks ----------
const recsAll = files.flatMap((f) => f.recs.map((r) => ({ r, f })))

console.log('\n## Sidechain / subagent')
console.log('meta.json key paths:')
const metaPaths = new Map()
for (const m of metaJson) {
  try {
    const j = JSON.parse(readFileSync(m, 'utf8'))
    collect(j, '', (p, t) => p && incr(metaPaths, `${p}:${t}`))
  } catch {
    incr(metaPaths, '(unparseable):x')
  }
}
console.log([...metaPaths].map(([k, n]) => `${k}=${n}`).join('; '))
for (const kind of ['main', 'subagent']) {
  const sel = recsAll.filter((x) => (kind === 'subagent') === x.f.isSub)
  const c = {
    n: sel.length,
    isSidechainTrue: sel.filter((x) => x.r.isSidechain === true).length,
    isSidechainFalse: sel.filter((x) => x.r.isSidechain === false).length,
    hasAgentId: sel.filter((x) => 'agentId' in x.r).length,
    hasSessionId: sel.filter((x) => 'sessionId' in x.r).length
  }
  console.log(`${kind}: ${JSON.stringify(c)}`)
}
// sessionId of subagent records vs the parent session folder name
{
  let match = 0
  let mismatch = 0
  let agentFileNameMatchesAgentId = 0
  let agentFileTotal = 0
  for (const f of files.filter((x) => x.isSub)) {
    const parentSession = f.rel[f.rel.indexOf('subagents') - 1]
    const base = f.rel[f.rel.length - 1].replace(/\.jsonl$/, '')
    agentFileTotal++
    if (f.recs.some((r) => typeof r.agentId === 'string' && base === 'agent-' + r.agentId))
      agentFileNameMatchesAgentId++
    for (const r of f.recs) {
      if (r.sessionId === parentSession) match++
      else mismatch++
    }
  }
  console.log(
    `subagent records sessionId == parent session folder: ${match}, different: ${mismatch}; files whose name is agent-<agentId>: ${agentFileNameMatchesAgentId}/${agentFileTotal}`
  )
}
// message.id overlap between subagent and main files
{
  const mainIds = new Set()
  const subIds = new Set()
  for (const { r, f } of recsAll)
    if (r.type === 'assistant' && r.message?.id) (f.isSub ? subIds : mainIds).add(r.message.id)
  let overlap = 0
  for (const id of subIds) if (mainIds.has(id)) overlap++
  console.log(
    `assistant message.id: main ${mainIds.size}, subagent ${subIds.size}, shared ${overlap}`
  )
}
// Do subagent first records' parentUuid resolve in the same file?
{
  let first = 0
  let firstNullParent = 0
  for (const f of files.filter((x) => x.isSub)) {
    if (!f.recs.length) continue
    first++
    if (f.recs[0].parentUuid == null) firstNullParent++
  }
  console.log(`subagent files: ${first}; first record parentUuid null: ${firstNullParent}`)
}
// parentUuid resolution across all files
{
  let total = 0
  let inFile = 0
  let inOtherFile = 0
  let nullParent = 0
  const idToFile = new Map()
  for (const { r, f } of recsAll) if (typeof r.uuid === 'string') idToFile.set(r.uuid, f.f)
  for (const { r, f } of recsAll) {
    if (!('parentUuid' in r)) continue
    total++
    if (r.parentUuid == null) nullParent++
    else if (idToFile.get(r.parentUuid) === f.f) inFile++
    else if (idToFile.has(r.parentUuid)) inOtherFile++
  }
  console.log(
    `parentUuid: total ${total}, null ${nullParent}, resolves same file ${inFile}, other file ${inOtherFile}, unresolved ${total - nullParent - inFile - inOtherFile}`
  )
}
// sessionId vs filename
{
  let ok = 0
  let bad = 0
  let missing = 0
  for (const f of files.filter((x) => !x.isSub)) {
    const base = f.rel[f.rel.length - 1].replace(/\.jsonl$/, '')
    for (const r of f.recs) {
      if (r.sessionId === undefined) missing++
      else if (r.sessionId === base) ok++
      else bad++
    }
  }
  console.log(`main files: sessionId == filename ${ok}, differs ${bad}, absent ${missing}`)
  const snake = recsAll.filter((x) => 'session_id' in x.r)
  console.log(
    `session_id (snake) records: ${snake.length}, of which without sessionId: ${snake.filter((x) => !('sessionId' in x.r)).length}`
  )
}

console.log('\n## Duplicate assistant usage by message.id')
{
  const byId = new Map()
  for (const { r, f } of recsAll) {
    if (r.type !== 'assistant' || !r.message?.id) continue
    getMap(byId, r.message.id, () => []).push({
      u: JSON.stringify(r.message.usage ?? null),
      f: f.f,
      r
    })
  }
  let groupsN = 0
  let multi = 0
  let maxSize = 0
  let nonIdentical = 0
  let crossFile = 0
  const diffKeys = new Map()
  let noUsage = 0
  let sizeOne = 0
  for (const arr of byId.values()) {
    groupsN++
    maxSize = Math.max(maxSize, arr.length)
    if (arr.length === 1) sizeOne++
    if (arr.length > 1) multi++
    if (new Set(arr.map((x) => x.f)).size > 1) crossFile++
    if (arr.some((x) => x.u === 'null')) noUsage++
    if (new Set(arr.map((x) => x.u)).size > 1) {
      nonIdentical++
      const objs = arr.map((x) => JSON.parse(x.u) ?? {})
      for (const k of new Set(objs.flatMap((o) => Object.keys(o))))
        if (new Set(objs.map((o) => JSON.stringify(o[k]))).size > 1) incr(diffKeys, k)
    }
  }
  const noId = recsAll.filter((x) => x.r.type === 'assistant' && !x.r.message?.id).length
  console.log(
    `assistant records ${[...byId.values()].reduce((a, b) => a + b.length, 0)} (+${noId} without message.id); unique message.id ${groupsN}; groups>1 record ${multi}; single ${sizeOne}; max group size ${maxSize}`
  )
  console.log(
    `groups with differing usage: ${nonIdentical}; differing keys: ${[...diffKeys].map(([k, n]) => `${k}=${n}`).join(', ') || 'none'}; groups spanning >1 file: ${crossFile}; groups with a null usage record: ${noUsage}`
  )
  // for differing groups: does the LAST record hold the max output_tokens?
  let lastIsMax = 0
  let firstIsMax = 0
  let diffN = 0
  for (const arr of byId.values()) {
    if (new Set(arr.map((x) => x.u)).size < 2) continue
    const outs = arr.map((x) => JSON.parse(x.u)?.output_tokens ?? 0)
    const mx = Math.max(...outs)
    diffN++
    if (outs[outs.length - 1] === mx) lastIsMax++
    if (outs[0] === mx) firstIsMax++
  }
  console.log(
    `differing groups: last record has max output_tokens ${lastIsMax}/${diffN}, first has ${firstIsMax}/${diffN}`
  )
}

console.log('\n## User records: content shape x origin')
{
  const tab = new Map()
  for (const { r } of recsAll) {
    if (r.type !== 'user') continue
    const c = r.message?.content
    let shape
    if (typeof c === 'string') shape = 'string'
    else if (Array.isArray(c))
      shape = 'list[' + [...new Set(c.map((b) => b?.type ?? '?'))].sort().join('+') + ']'
    else shape = jsType(c)
    const ok =
      r.origin && typeof r.origin.kind === 'string' && SAFE_VALUE.test(r.origin.kind)
        ? r.origin.kind
        : r.origin
          ? 'origin-other'
          : 'no-origin'
    const to =
      typeof r.turnOrigin === 'string' && SAFE_VALUE.test(r.turnOrigin)
        ? r.turnOrigin
        : 'no-turnOrigin'
    const flags = `isMeta=${r.isMeta ?? 'absent'},hasToolUseResult=${'toolUseResult' in r},hasPromptId=${'promptId' in r},sidechain=${r.isSidechain ?? 'absent'}`
    incr(tab, `${shape} | origin.kind=${ok} | turnOrigin=${to} | ${flags}`)
  }
  for (const [k, n] of [...tab].sort((a, b) => b[1] - a[1])) console.log(`${n}  ${k}`)
}

console.log('\n## cost-state per session')
{
  const bySession = new Map()
  for (const { r, f } of recsAll)
    if (r.type === 'cost-state') getMap(bySession, f.f, () => []).push(r)
  const counts = [...bySession.values()].map((a) => a.length)
  const sessionsWithAnyRecord = new Set(recsAll.filter((x) => !x.f.isSub).map((x) => x.f.f)).size
  console.log(
    `files with cost-state: ${bySession.size}/${sessionsWithAnyRecord} main files; records per file min..max: ${Math.min(...counts, Infinity)}..${Math.max(...counts, -Infinity)}`
  )
  let lastIsMax = 0
  let monotonic = 0
  let emptyLastModelUsage = 0
  const topKeys = new Map()
  for (const arr of bySession.values()) {
    const costs = arr.map((r) => r.totalCostUSD ?? r.cost?.totalCostUSD ?? null)
    const nums = costs.filter((c) => typeof c === 'number')
    if (nums.length && costs[costs.length - 1] === Math.max(...nums)) lastIsMax++
    if (nums.every((c, i) => i === 0 || c >= nums[i - 1])) monotonic++
    const last = arr[arr.length - 1]
    const mu = last.modelUsage ?? last.cost?.modelUsage
    if (!mu || Object.keys(mu).length === 0) emptyLastModelUsage++
    for (const k of Object.keys(last)) incr(topKeys, k + ':' + jsType(last[k]))
  }
  console.log(
    `files where last record has max totalCostUSD: ${lastIsMax}/${bySession.size}; non-decreasing sequence: ${monotonic}/${bySession.size}; last record with empty modelUsage: ${emptyLastModelUsage}`
  )
  console.log(
    'top-level keys of last record: ' + [...topKeys].map(([k, n]) => `${k}=${n}`).join(', ')
  )
  const modelKeys = new Set()
  for (const { r } of recsAll)
    if (r.type === 'cost-state')
      for (const k of Object.keys(r.modelUsage ?? r.cost?.modelUsage ?? {}))
        if (/^claude[-\w.]*$/i.test(k)) modelKeys.add(k)
  console.log('cost-state modelUsage model names: ' + [...modelKeys].join(', '))
  // cost-state in subagent files?
  console.log(
    `cost-state in subagent files: ${recsAll.filter((x) => x.f.isSub && x.r.type === 'cost-state').length}`
  )
}

console.log('\n## toolUseResult.interrupted and tool_result is_error')
{
  const tur = recsAll.filter((x) => x.r.toolUseResult && typeof x.r.toolUseResult === 'object')
  const c = new Map()
  for (const { r } of tur)
    incr(
      c,
      'interrupted=' +
        ('interrupted' in r.toolUseResult ? String(r.toolUseResult.interrupted) : 'absent')
    )
  console.log(
    `user records with object toolUseResult: ${tur.length}; ` +
      [...c].map(([k, n]) => `${k}:${n}`).join(', ')
  )
  const tc = new Map()
  for (const { r } of recsAll) {
    if (r.type !== 'user' || !Array.isArray(r.message?.content)) continue
    for (const b of r.message.content)
      if (b?.type === 'tool_result')
        incr(tc, 'is_error=' + (b.is_error === undefined ? 'absent' : String(b.is_error)))
  }
  console.log('tool_result blocks: ' + [...tc].map(([k, n]) => `${k}:${n}`).join(', '))
  const turStr = recsAll.filter(
    (x) => x.r.toolUseResult !== undefined && typeof x.r.toolUseResult !== 'object'
  ).length
  console.log(`user records with non-object toolUseResult (string etc.): ${turStr}`)
}

console.log('\n## permissionDecision shapes (key sets by decision)')
{
  const m = new Map()
  for (const { r } of recsAll) {
    const pd = r.permissionDecision
    if (!pd || typeof pd !== 'object') continue
    const d = typeof pd.decision === 'string' && SAFE_VALUE.test(pd.decision) ? pd.decision : '?'
    const src = typeof pd.source === 'string' && SAFE_VALUE.test(pd.source) ? pd.source : '?'
    const rt = pd.reasonType ?? pd.reasonCode
    const rts =
      typeof rt === 'string' && SAFE_VALUE.test(rt) ? rt : rt === undefined ? 'none' : '<other>'
    incr(
      m,
      `decision=${d} source=${src} reason=${rts} keys=[${Object.keys(pd).map(segKey).sort().join(',')}] on type=${r.type}`
    )
  }
  for (const [k, n] of [...m].sort((a, b) => b[1] - a[1])) console.log(`${n}  ${k}`)
}

console.log('\n## Compaction / rate-limit candidate key paths (names only)')
{
  const re1 = /compact|summar|truncat/i
  const re2 = /rate|limit|window|quota|reset|overage|retry/i
  const hit1 = new Map()
  const hit2 = new Map()
  for (const [g, grp] of groups)
    for (const p of grp.paths.keys()) {
      if (re1.test(p)) incr(hit1, `${g}: ${p}`)
      if (re2.test(p)) incr(hit2, `${g}: ${p}`)
    }
  console.log('compaction-like: ' + ([...hit1.keys()].join('; ') || 'none'))
  console.log('rate-limit-like: ' + ([...hit2.keys()].join('; ') || 'none'))
  const subs = new Map()
  for (const { r } of recsAll)
    if (r.type === 'system')
      incr(subs, typeof r.subtype === 'string' && SAFE_VALUE.test(r.subtype) ? r.subtype : '?')
  console.log('system subtypes: ' + [...subs].map(([k, n]) => `${k}:${n}`).join(', '))
  console.log(
    'top-level types containing compact: ' +
      ([...typeCounts.keys()].filter((t) => re1.test(t)).join(', ') || 'none')
  )
  const flag = recsAll.filter(
    (x) => x.r.isCompactSummary === true || x.r.isVisibleInTranscriptOnly === true
  ).length
  console.log(`records with isCompactSummary/isVisibleInTranscriptOnly true: ${flag}`)
}

console.log('\n## Does cost-state include subagent usage? (token totals only)')
{
  const sumUsage = (recs) => {
    const seen = new Set()
    const t = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 }
    for (const r of recs) {
      if (r.type !== 'assistant' || !r.message?.id || seen.has(r.message.id)) continue
      seen.add(r.message.id)
      const u = r.message.usage ?? {}
      t.input += u.input_tokens ?? 0
      t.output += u.output_tokens ?? 0
      t.cacheRead += u.cache_read_input_tokens ?? 0
      t.cacheCreate += u.cache_creation_input_tokens ?? 0
    }
    return t
  }
  for (const f of files.filter((x) => !x.isSub)) {
    const cs = f.recs.filter((r) => r.type === 'cost-state')
    if (!cs.length) continue
    const session = f.rel[f.rel.length - 1].replace(/\.jsonl$/, '')
    const subs = files.filter((x) => x.isSub && x.rel.includes(session))
    if (!subs.length) continue
    const last = cs[cs.length - 1]
    const cost = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 }
    for (const m of Object.values(last.modelUsage ?? {})) {
      cost.input += m.inputTokens ?? 0
      cost.output += m.outputTokens ?? 0
      cost.cacheRead += m.cacheReadInputTokens ?? 0
      cost.cacheCreate += m.cacheCreationInputTokens ?? 0
    }
    const main = sumUsage(f.recs)
    const sub = sumUsage(subs.flatMap((s) => s.recs))
    console.log(
      `session with ${subs.length} subagent files: cost-state ${JSON.stringify(cost)}; main-only ${JSON.stringify(main)}; subagent-only ${JSON.stringify(sub)}`
    )
  }
}
