import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const nodiaFleetRequest = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    z.object({ action: z.enum(['list', 'pauseAll']) }),
    z.object({ action: z.literal('tick'), active: z.array(z.string().min(1).max(4096)) }),
    z.object({
      action: z.literal('extend'),
      limitAt: z.number().int().positive(),
      id: z.string().regex(/^[\w-]{1,128}\.[\w-]{1,128}$/)
    }),
    z.object({
      action: z.enum(['pause', 'reconnect', 'destroy']),
      id: z.string().regex(/^[\w-]{1,128}\.[\w-]{1,128}$/)
    })
  ])
)

export const nodiaInventory = lazyZodSchema(() =>
  z.object({
    error: z.boolean(),
    failures: z.array(z.object({ remediation: z.string() })).optional(),
    pending: z.array(z.string()).optional(),
    unavailable: z.boolean().optional(),
    policy: z.object({
      idleMs: z.number().int().positive(),
      windowMs: z.number().int().positive(),
      heartbeatMs: z.number().int().positive()
    }),
    nextTickMs: z.number().int().min(1000).max(2147483647).nullable(),
    machines: z.array(
      z.object({
        id: z.string().regex(/^[\w-]{1,128}\.[\w-]{1,128}$/),
        name: z.string().min(1).max(256),
        workspaceId: z.string().min(1).max(256),
        current: z.boolean().optional(),
        previousInstance: z
          .string()
          .regex(/^[\w-]{1,128}\.[\w-]{1,128}$/)
          .optional(),
        sshCommand: z.string().max(8192).optional(),
        warning: z.enum(['idle', 'limit']).optional(),
        canExtend: z.boolean(),
        state: z.string().regex(/^[A-Z_]+$/),
        cpu: z.number().nonnegative(),
        memoryGb: z.number().nonnegative(),
        diskGb: z.number().nonnegative(),
        hourly: z.number().nonnegative(),
        totalUsd: z.number().nonnegative().optional(),
        runningSeconds: z.number().nonnegative().optional(),
        deadline: z.number().int().positive().optional(),
        limitAt: z.number().int().positive().optional(),
        canPause: z.boolean(),
        canRecover: z.boolean(),
        canDestroy: z.boolean()
      })
    )
  })
)

export type NodiaFleetRequest = z.infer<typeof nodiaFleetRequest>
type Inventory = z.infer<typeof nodiaInventory>
export type NodiaPolicy = Inventory['policy']
export type NodiaMachine = Omit<Inventory['machines'][number], 'workspaceId'> & {
  nodiaWorkspaceId: string
  orphan: boolean
  workspaceId?: string
  windowMs: number
}
export type NodiaFleetResult = {
  machines: NodiaMachine[]
  unavailable?: boolean
  error?: boolean
  message?: string
  policy?: NodiaPolicy
  nextTickMs?: number | null
}
