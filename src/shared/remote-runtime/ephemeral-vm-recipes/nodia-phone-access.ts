import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

// The renderer names one of these actions. It can never send a Nodia method of its own.
export const nodiaPhoneRequest = lazyZodSchema(() => {
  const invitation = z.string().regex(/^iv-[a-f0-9]{32}$/)
  const address = z.string().trim().max(255)
  return z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('status') }),
    z.strictObject({
      action: z.literal('start'),
      include: z.enum(['all', 'current']),
      relay: address.optional(),
      app: address.optional()
    }),
    z.strictObject({ action: z.literal('poll'), invitation }),
    z.strictObject({ action: z.literal('cancel'), invitation }),
    z.strictObject({
      action: z.literal('approve'),
      invitation,
      verification: z.string().regex(/^\d{6}$/),
      open: z.boolean()
    }),
    z.strictObject({ action: z.literal('revoke'), device: z.string().regex(/^[\w-]{43}$/) })
  ])
})
export type NodiaPhoneRequest = z.infer<typeof nodiaPhoneRequest>

const text = () => z.string().max(200)
const enrollment = () =>
  z.object({
    workspace: z.string(),
    label: text(),
    state: z.enum(['enrolled', 'deferred', 'excluded', 'failed', 'stale']),
    reason: text().optional()
  })
const device = () =>
  z.object({
    device: z.string(),
    label: text(),
    platform: text(),
    scopes: z.array(z.string()),
    until: z.number(),
    revocation: z.enum(['pending', 'acknowledged']).optional()
  })
// Unlisted fields are dropped here. That is how the invitation link stays in the main process.
export const nodiaPhoneResults = {
  capabilities: lazyZodSchema(() =>
    z.object({
      protocol: z.literal(1),
      enabled: z.boolean(),
      relay: z.string().optional(),
      app: z.string().optional()
    })
  ),
  devices: lazyZodSchema(() => z.array(device()).max(64)),
  started: lazyZodSchema(() =>
    z.object({
      invitation: z.string(),
      expiresAt: z.number(),
      code: z.string().regex(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/),
      // Only drawing commands for whole modules, so nothing else can reach the SVG.
      qr: z.object({
        size: z.number().int().min(21).max(177),
        path: z.string().regex(/^(M\d+ \d+h\d+v1h-\d+z)+$/)
      }),
      preview: z.array(enrollment()).max(256)
    })
  ),
  polled: lazyZodSchema(() =>
    z.object({
      state: z.enum(['waiting', 'verify', 'paired', 'expired', 'cancelled', 'failed']),
      candidate: z
        .object({ label: text(), platform: text(), verification: z.string().regex(/^\d{6}$/) })
        .optional()
    })
  ),
  approved: lazyZodSchema(() =>
    z.object({ replication: z.object({ independentCopy: z.boolean() }) })
  )
}
export type NodiaPhoneDevice = z.infer<ReturnType<typeof device>>
export type NodiaPhoneStarted = z.infer<(typeof nodiaPhoneResults)['started']>
export type NodiaPhonePolled = z.infer<(typeof nodiaPhoneResults)['polled']>

type Failed = { ok: false; message?: string }
export type NodiaPhoneReplies = {
  status: { ok: true; configured: boolean; devices: NodiaPhoneDevice[] } | Failed
  start: ({ ok: true } & NodiaPhoneStarted) | Failed
  poll: ({ ok: true } & NodiaPhonePolled) | Failed
  cancel: { ok: true } | Failed
  approve: { ok: true; independentCopy: boolean } | Failed
  revoke: { ok: true; devices: NodiaPhoneDevice[] } | Failed
}
export type NodiaPhoneReply = NodiaPhoneReplies[keyof NodiaPhoneReplies]
export type NodiaPhoneAccessApi = <A extends NodiaPhoneRequest['action']>(
  request: Extract<NodiaPhoneRequest, { action: A }>
) => Promise<NodiaPhoneReplies[A]>
