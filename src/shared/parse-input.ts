import type { z } from 'zod'

/** The parsed value, or null when `input` does not match `schema`. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> | null {
  const result = schema.safeParse(input)
  return result.success ? result.data : null
}

/** The parsed value, or an error with a fixed `message`. The message never repeats the input. */
export function parseOrThrow<S extends z.ZodType>(
  schema: S,
  input: unknown,
  message: string
): z.output<S> {
  const result = schema.safeParse(input)
  if (!result.success) throw new Error(message)
  return result.data
}
