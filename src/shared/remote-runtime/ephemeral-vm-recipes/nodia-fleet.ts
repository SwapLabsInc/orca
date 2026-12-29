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
    machines: z.array(
      z.object({
        id: z.string().regex(/^[\w-]{1,128}\.[\w-]{1,128}$/),
        name: z.string().regex(/^nodia-[a-f0-9]{24}$/),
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
export type NodiaMachine = z.infer<typeof nodiaInventory>['machines'][number] & {
  orphan: boolean
  workspaceId?: string
  sshCommand?: string
}
export type NodiaFleetResult = { machines: NodiaMachine[]; unavailable?: boolean; error?: boolean }
