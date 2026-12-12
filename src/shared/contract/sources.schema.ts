import { z } from 'zod'

/** Shape only. Whether the path is usable is decided by `validateSource`, which reads the file system. */
export const sourcePathRequestSchema = z.object({ path: z.string().max(4096) })

export const sourceRemoveRequestSchema = z.object({ id: z.string() })
