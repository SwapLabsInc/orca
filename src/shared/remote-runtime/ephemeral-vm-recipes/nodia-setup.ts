import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const nodiaRequest = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    z.object({ action: z.literal('status') }),
    z.object({
      action: z.literal('login'),
      id: z.string().uuid(),
      token: z.string().trim().min(1).max(520).optional(),
      disconnect: z.boolean()
    }),
    z.object({ action: z.literal('cancelLogin'), id: z.string().uuid() }),
    z.object({ action: z.literal('setup'), token: z.string().trim().min(1).max(520).optional() }),
    z.object({ action: z.literal('prepare') }),
    z.object({ action: z.literal('logout') })
  ])
)

export const nodiaStatus = lazyZodSchema(() =>
  z.object({
    ready: z.boolean(),
    tenki: z.enum(['missing', 'verified', 'unverified']),
    reauthRequired: z.boolean().optional(),
    source: z.enum(['none', 'environment', 'agentbox', 'keychain']),
    hub: z.enum(['managed', 'external', 'stopped', 'unavailable']),
    image: z.enum(['ready', 'missing', 'unchecked', 'unavailable']),
    github: z.boolean(),
    claude: z.boolean(),
    codex: z.boolean()
  })
)

export type NodiaRequest = z.infer<typeof nodiaRequest>
export type NodiaStatus = z.infer<typeof nodiaStatus>
export type NodiaResult =
  | { status: NodiaStatus }
  | {
      error:
        | 'missing'
        | 'platform'
        | 'busy'
        | 'browser'
        | 'cancelled'
        | 'key'
        | 'vault'
        | 'install'
        | 'hub'
        | 'image'
        | 'failed'
    }
