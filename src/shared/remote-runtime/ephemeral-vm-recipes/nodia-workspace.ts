import type { NodiaAccess } from './nodia-access'
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const nodiaWorkspaceRequest = lazyZodSchema(() => {
  const ref = z.string().regex(/^cp-[a-f0-9]{32}$/)
  const target = z.object({ workspaceId: z.string().regex(/^ws-[a-f0-9]{24}$/) })
  const expected = z.string().regex(/^[\w-]{1,128}\.[\w-]{1,128}$/)
  return z.discriminatedUnion('method', [
    z.strictObject({
      method: z.literal('credentials.preferences'),
      repoId: z.string().min(1),
      provider: z.string().regex(/^[a-f0-9]{64}$/)
    }),
    z.strictObject({
      method: z.literal('credentials.reconnect'),
      target,
      expected,
      agent: z.enum(['claude', 'codex']),
      acceptCredentialAccess: z.literal(true)
    }),
    z.object({ method: z.literal('workspace.review'), target, expected }),
    z.object({
      method: z.literal('checkpoint.create'),
      target,
      expected,
      acceptSnapshot: z.literal(true)
    }),
    z.object({ method: z.literal('checkpoint.remove'), target, ref, confirm: z.literal(true) }),
    z.object({
      method: z.literal('workspace.restore'),
      target,
      expected,
      ref,
      operationId: z.string().uuid(),
      acceptCharges: z.literal(true),
      acceptSnapshot: z.literal(true)
    })
  ])
})
export const nodiaReview = lazyZodSchema(() => {
  const agent = z.enum(['signed_in', 'needs_login', 'unavailable', 'unknown'])
  return z.object({
    running: z.boolean(),
    git: z.object({ changes: z.boolean(), unpushed: z.boolean() }).nullish(),
    credentials: z
      .object({
        git: z.enum(['brokered', 'local', 'rejected', 'unknown']),
        claude: agent,
        codex: agent,
        actions: z.array(
          z.object({
            where: z.enum(['guest', 'host']),
            command: z.enum(['gh auth login', 'claude auth login', 'codex login --device-auth'])
          })
        )
      })
      .optional(),
    checkpoints: z.array(
      z.object({
        ref: z.string().regex(/^cp-[a-f0-9]{32}$/),
        createdAt: z.number().int().positive(),
        available: z.boolean()
      })
    )
  })
})
export type NodiaWorkspaceRequest = z.infer<typeof nodiaWorkspaceRequest>
export type NodiaReview = z.infer<typeof nodiaReview>
export type NodiaWorkspaceReply =
  | { ok: false; message?: string }
  | { ok: true; review?: NodiaReview; access?: NodiaAccess; canRemember?: boolean }
