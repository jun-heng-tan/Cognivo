// Pure classifier for the transcript reader (spec §7.2): one raw record in, one item per entry out. Lives with the
// parser because the parser is the only module that knows the file format; the importer shares its typed-prompt rule
// so turn ids from here match the stored `turns` rows. Rules adapted from omnilogue's classifier (MIT).
import type { EntryKind } from '../../../shared/ipc-contract'

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * A user record the importer counts as a turn: a human origin, string content, not meta, with a uuid. Whatever kind
 * the record is shown as (a skill or custom slash command is written with a human origin), it starts a turn.
 */
export function isTypedPrompt(rec: unknown): boolean {
  if (!isObj(rec)) return false
  const msg = isObj(rec.message) ? rec.message : null
  const origin = isObj(rec.origin) ? rec.origin : null
  return (
    origin?.kind === 'human' &&
    typeof msg?.content === 'string' &&
    rec.isMeta !== true &&
    str(rec.uuid) !== null
  )
}

/** Wrappers Claude Code adds around text it injects. Only a text that is wholly made of these is hidden. */
const INJECTED_WRAPPERS = new Set([
  'system-reminder',
  'local-command-caveat',
  'bash-stdout',
  'bash-stderr',
  'user-prompt-submit-hook'
])

const INTERRUPTED = '[Request interrupted by user'

export type Classified =
  | { kind: 'prompt' | 'text' | 'thinking' | 'notification'; at: string | null; text: string }
  | { kind: 'injected'; at: string | null; label: string; text: string }
  /** `command` null is output only (`<local-command-stdout|stderr>`), merged into the previous slash entry. */
  | {
      kind: 'slash'
      at: string | null
      command: string | null
      args: string
      output: string | null
    }
  /** A boundary carries the figures; a summary (`isCompactSummary`) carries the text. */
  | {
      kind: 'compaction'
      at: string | null
      trigger: string | null
      preTokens: number | null
      postTokens: number | null
      summary: string | null
      isSummary: boolean
    }
  | { kind: 'system'; at: string | null; subtype: string; text: string | null }
  | {
      kind: 'tool_call'
      at: string | null
      messageId: string | null
      toolUseId: string
      tool: string
      input: Obj
    }
  | {
      kind: 'tool_result'
      at: string | null
      toolUseId: string
      isError: boolean | null
      text: string
    }

/** Text of a message content: a string, or the text blocks of a list joined by a newline. */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((b) => (isObj(b) && b.type === 'text' && typeof b.text === 'string' ? [b.text] : []))
    .join('\n')
}

/** The label of a text made only of allowlisted wrappers, else null. */
function wrapperLabel(text: string): string | null {
  let rest = text.trim()
  let first: string | null = null
  while (rest.length > 0) {
    const open = /^<([a-z][a-z0-9-]*)>/.exec(rest)
    if (!open || !INJECTED_WRAPPERS.has(open[1])) return null
    const close = rest.indexOf(`</${open[1]}>`)
    if (close < 0) return null
    first ??= open[1]
    rest = rest.slice(close + open[1].length + 3).trim()
  }
  return first
}

const tagBody = (text: string, tag: string): string | null => {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)
  return m ? m[1].trim() : null
}

/** Tool result content: text blocks joined; an image is shown as a marker, never its data. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((b) => {
      if (!isObj(b)) return []
      if (b.type === 'text' && typeof b.text === 'string') return [b.text]
      return b.type === 'image' ? ['[image]'] : []
    })
    .join('\n')
}

function classifyUser(rec: Obj): Classified[] {
  const at = str(rec.timestamp)
  const content = isObj(rec.message) ? rec.message.content : undefined
  if (rec.isCompactSummary === true) {
    return [
      {
        kind: 'compaction',
        at,
        trigger: null,
        preTokens: null,
        postTokens: null,
        summary: textOf(content),
        isSummary: true
      }
    ]
  }

  const out: Classified[] = []
  if (Array.isArray(content)) {
    for (const b of content) {
      if (!isObj(b) || b.type !== 'tool_result') continue
      const id = str(b.tool_use_id)
      if (!id) continue
      out.push({
        kind: 'tool_result',
        at,
        toolUseId: id,
        isError: typeof b.is_error === 'boolean' ? b.is_error : null,
        text: resultText(b.content)
      })
    }
  }
  // Text beside the results (rare) is classified as below; a record of results alone is done.
  const text = Array.isArray(content)
    ? textOf(content.filter((b) => !(isObj(b) && b.type === 'tool_result')))
    : textOf(content)
  if (out.length > 0 && text.trim() === '') return out

  const trimmed = text.trim()
  if (rec.isMeta === true || (Array.isArray(content) && trimmed === '')) {
    return [...out, { kind: 'injected', at, label: wrapperLabel(text) ?? 'meta', text }]
  }
  // Built-in commands start with <command-name>; skill and custom commands with <command-message>.
  const command = /^<command-(?:name|message)>/.test(trimmed)
    ? tagBody(trimmed, 'command-name')
    : null
  if (command !== null) {
    return [
      ...out,
      { kind: 'slash', at, command, args: tagBody(trimmed, 'command-args') ?? '', output: null }
    ]
  }
  const stream = /^<local-command-(stdout|stderr)>/.exec(trimmed)
  if (stream) {
    const body = tagBody(trimmed, `local-command-${stream[1]}`) ?? ''
    return [...out, { kind: 'slash', at, command: null, args: '', output: body }]
  }
  if (trimmed.startsWith('<task-notification>')) {
    return [...out, { kind: 'notification', at, text }]
  }
  const label = wrapperLabel(text)
  if (label !== null) return [...out, { kind: 'injected', at, label, text }]
  if (trimmed.startsWith(INTERRUPTED)) {
    return [...out, { kind: 'injected', at, label: 'interrupted', text }]
  }
  // Anything else is shown as a prompt: safer than hiding typed text. Whether it starts a turn is `isTypedPrompt`.
  if (typeof content !== 'string' && trimmed === '') return out
  return [...out, { kind: 'prompt', at, text }]
}

function classifyAssistant(rec: Obj): Classified[] {
  const at = str(rec.timestamp)
  const msg = isObj(rec.message) ? rec.message : null
  if (!msg || !Array.isArray(msg.content)) return []
  const messageId = str(msg.id)
  const out: Classified[] = []
  for (const b of msg.content) {
    if (!isObj(b)) continue
    if (b.type === 'text' && typeof b.text === 'string' && b.text !== '') {
      out.push({ kind: 'text', at, text: b.text })
    } else if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking !== '') {
      out.push({ kind: 'thinking', at, text: b.thinking })
    } else if (b.type === 'tool_use') {
      const id = str(b.id)
      const tool = str(b.name)
      if (id && tool) {
        out.push({
          kind: 'tool_call',
          at,
          messageId,
          toolUseId: id,
          tool,
          input: isObj(b.input) ? b.input : {}
        })
      }
    }
  }
  return out
}

function classifySystem(rec: Obj): Classified[] {
  const at = str(rec.timestamp)
  const subtype = str(rec.subtype)
  if (subtype === 'compact_boundary') {
    const cm = isObj(rec.compactMetadata) ? rec.compactMetadata : {}
    return [
      {
        kind: 'compaction',
        at,
        trigger: str(cm.trigger),
        preTokens: num(cm.preTokens),
        postTokens: num(cm.postTokens),
        summary: null,
        isSummary: false
      }
    ]
  }
  return [{ kind: 'system', at, subtype: subtype ?? 'none', text: str(rec.content) }]
}

/**
 * The entries of one record, in order. Record types the parser skips (attachments, file history, ...) give none.
 * Never throws. Turns are not decided here: a record starts one when `isTypedPrompt` holds, whatever its kind.
 */
export function classifyRecord(rec: unknown): Classified[] {
  if (!isObj(rec)) return []
  switch (rec.type) {
    case 'user':
      return classifyUser(rec)
    case 'assistant':
      return classifyAssistant(rec)
    case 'system':
      return classifySystem(rec)
    default:
      return []
  }
}

export type { EntryKind }
