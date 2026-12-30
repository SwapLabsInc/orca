import type { NodiaAccess } from './nodia-access'
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const time = () => z.number().int().positive()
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
    }),
    z.strictObject({ method: z.literal('power.get') }),
    z.strictObject({ method: z.literal('power.set'), awayMs: time() })
  ])
)
// How long a Luxor VM keeps running after this computer was last seen, and what may be chosen.
export const nodiaPower = lazyZodSchema(() =>
  z.object({ awayMs: time(), choices: z.array(time()).min(1).max(24) })
)
export type NodiaWorkspaceRequest = z.infer<typeof nodiaWorkspaceRequest>
export type NodiaWorkspaceReply =
  | { ok: false; message?: string }
  | { ok: true; access?: NodiaAccess; power?: z.infer<typeof nodiaPower> }
