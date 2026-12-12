import { z } from 'zod'
import { LABEL_KINDS, LABEL_LIMITS, normalizeName } from '../labels'
import { SESSION_PAGE_SIZE } from '../sessions'
import { sessionIdSchema } from './common.schema'

/** Whitespace collapsed first, then 1 to `max` characters. */
const collapsed = (max: number) =>
  z.string().transform(normalizeName).pipe(z.string().min(1).max(max))

/** A name the user types: collapsed, 1 to `LABEL_LIMITS.name` characters. */
const labelName = collapsed(LABEL_LIMITS.name)

/** A name as stored, exactly as listed: a folder-named project can be long or hold runs of spaces. */
const storedName = z.string().min(1).max(1000)

/** Names without repeats ignoring case; the first spelling is kept. */
const labelNames = z
  .array(labelName)
  .max(LABEL_LIMITS.listItems)
  .transform((names) => {
    const seen = new Set<string>()
    return names.filter((n) => {
      const key = n.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  })

/**
 * Text that is length-checked as typed, then tidied: `tidy` runs after the limit, and an empty
 * result means "none" (null). Null itself is accepted as "none".
 */
const optionalText = (max: number, tidy: (s: string) => string) =>
  z
    .string()
    .max(max)
    .transform(tidy)
    .transform((s) => (s.length > 0 ? s : null))
    .nullable()
    .transform((v) => v ?? null)

/** Every user-settable field of one session (spec §5). Sent whole by Update. */
export const labelUpdateSchema = z.object({
  sessionId: sessionIdSchema,
  /** Null means Claude Code's title (or "Untitled session · …") applies. */
  title: optionalText(LABEL_LIMITS.title, normalizeName),
  /** Required: every session has a project. Created when no name matches ignoring case. */
  project: labelName,
  /** Whitespace only means none. */
  task: z
    .string()
    .transform(normalizeName)
    .pipe(z.string().max(LABEL_LIMITS.name))
    .transform((s) => (s.length > 0 ? s : null))
    .nullable(),
  taskTypes: labelNames,
  tags: labelNames,
  /** 1 to 5; null is "Not rated", never 0. */
  rating: z.number().int().min(1).max(5).nullable(),
  note: optionalText(LABEL_LIMITS.note, (s) => s.trim())
})
export type LabelUpdate = z.output<typeof labelUpdateSchema>

export const bulkNameChangeSchema = z
  .object({ add: labelNames, remove: labelNames })
  .refine((change) => {
    const added = new Set(change.add.map((n) => n.toLowerCase()))
    return !change.remove.some((n) => added.has(n.toLowerCase()))
  })
export type BulkNameChange = z.output<typeof bulkNameChangeSchema>

/** One change to several sessions of the page (spec §6.3). Null means no change to that field. */
export const bulkEditSchema = z
  .object({
    sessionIds: z
      .array(sessionIdSchema)
      .min(1)
      .max(SESSION_PAGE_SIZE)
      .refine((ids) => new Set(ids).size === ids.length),
    tags: bulkNameChangeSchema,
    taskTypes: bulkNameChangeSchema,
    task: labelName.nullable(),
    project: labelName.nullable()
  })
  .refine(
    (edit) =>
      edit.tags.add.length + edit.tags.remove.length > 0 ||
      edit.taskTypes.add.length + edit.taskTypes.remove.length > 0 ||
      edit.task !== null ||
      edit.project !== null
  )
export type BulkEdit = z.output<typeof bulkEditSchema>

const kind = z.enum(LABEL_KINDS)

export const labelAddSchema = z.object({ kind, name: labelName })
export type LabelAdd = z.output<typeof labelAddSchema>

export const labelRenameSchema = z.object({ kind, from: storedName, to: labelName })
export type LabelRename = z.output<typeof labelRenameSchema>

/** `sessions` is the count the user confirmed; a different real count deletes nothing. */
export const labelDeleteSchema = z.object({
  kind,
  name: storedName,
  sessions: z.number().int().min(0)
})
export type LabelDelete = z.output<typeof labelDeleteSchema>
