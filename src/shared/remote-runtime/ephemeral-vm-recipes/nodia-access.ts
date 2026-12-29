import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const nodiaAccess = lazyZodSchema(() =>
  z.strictObject({
    claude: z.boolean(),
    codex: z.boolean(),
    remember: z.boolean(),
    revision: z.string().regex(/^[a-f0-9]{64}$/)
  })
)

export type NodiaAccess = z.infer<typeof nodiaAccess>
export type NodiaAgent = 'claude' | 'codex'
