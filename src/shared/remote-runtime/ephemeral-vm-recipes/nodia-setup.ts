import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const nodiaRequest = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    z.object({ action: z.literal('status') }),
    z.strictObject({
      action: z.literal('updateRelay'),
      approval: z.string().regex(/^[a-f0-9]{64}$/),
      acceptDisconnect: z.literal(true)
    }),
    z.strictObject({
      action: z.literal('acceleration'),
      revision: z.string().regex(/^[0-9a-f]{64}$/),
      acceptProxyAndCharges: z.boolean()
    }),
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
    launch: z
      .object({
        acceleration: z
          .object({ enabled: z.boolean().nullable(), revision: z.string().regex(/^[0-9a-f]{64}$/) })
          .optional(),
        relayUpdate: z.boolean().optional(),
        accessScope: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        approval: z.string().regex(/^[0-9a-f]{64}$/),
        image: z.discriminatedUnion('kind', [
          z.object({
            kind: z.literal('recover'),
            id: z.string().regex(/^[\w-]{1,128}$/),
            createdAt: z.string()
          }),
          z.object({ kind: z.enum(['local', 'prebuilt', 'build']) })
        ]),
        available: z.array(z.string()),
        install: z.boolean(),
        network: z.enum(['unknown', 'observed', 'restricted']),
        issue: z.enum(['quota', 'base']).optional()
      })
      .optional(),
    nextAction: z.enum(['login', 'setup', 'prepare', 'retry', 'ready']),
    hubUsable: z.boolean(),
    canLogout: z.boolean(),
    disconnectRequired: z.boolean(),
    capabilities: z
      .object({
        provider: z.string(),
        name: z.string(),
        browserLogin: z.boolean(),
        defaultSize: z.string(),
        sizes: z
          .array(
            z.object({
              id: z.string().regex(/^[\w-]{1,128}$/),
              cpu: z.number().positive(),
              memoryGb: z.number().positive(),
              diskGb: z.number().positive(),
              hourlyUsd: z.number().nonnegative()
            })
          )
          .min(1)
      })
      .refine((catalog) => catalog.sizes.some((size) => size.id === catalog.defaultSize)),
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
        | 'node_version'
        | 'provider'
        | 'install'
        | 'hub'
        | 'image'
        | 'failed'
    }
