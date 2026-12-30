import type { NodiaAccess } from './nodia-access'
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const nodiaWorkspaceRequest = lazyZodSchema(() =>
  z.discriminatedUnion('method', [
    z.strictObject({
      method: z.literal('credentials.preferences'),
      repoId: z.string().min(1),
      provider: z.string().regex(/^[a-f0-9]{64}$/)
    }),
    z.strictObject({
      method: z.literal('credentials.reconnect'),
      target: z.object({ workspaceId: z.string().regex(/^ws-[a-f0-9]{24}$/) }),
      expected: z.string().regex(/^[\w-]{1,128}\.[\w-]{1,128}$/),
      agent: z.enum(['claude', 'codex']),
      acceptCredentialAccess: z.literal(true)
    })
  ])
)
export type NodiaWorkspaceRequest = z.infer<typeof nodiaWorkspaceRequest>
export type NodiaWorkspaceReply =
  | { ok: false; message?: string }
  | { ok: true; access?: NodiaAccess }
