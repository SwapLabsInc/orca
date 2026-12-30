import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

// Nodia is bundled, pinned and checks its own replies in full. These name only what Orca reads, so
// that a reply of another shape ends as an error message before anything renders it.
const status = lazyZodSchema(() =>
  z.object({
    nextAction: z.string(),
    // Nodia's sentence whenever there is neither a plan nor a sign-in to offer.
    remediation: z.string().optional(),
    canLogout: z.boolean(),
    disconnectRequired: z.boolean(),
    reauthRequired: z.boolean().optional(),
    capabilities: z.object({
      browserLogin: z.boolean(),
      defaultSize: z.string(),
      sizes: z.array(z.object({ id: z.string(), label: z.string(), summary: z.string() }))
    }),
    launch: z
      .object({
        // Covers everything below, the running time included.
        approval: z.string(),
        accessScope: z.string().optional(),
        available: z.array(z.string()),
        awayMs: z.number(),
        notes: z.array(z.string()),
        // The text beside the checkbox. Absent when there is nothing to approve.
        consent: z.string().optional(),
        blocked: z
          .object({
            text: z.string(),
            label: z.string(),
            method: z.enum(['setup.status', 'setup.updateRelay'])
          })
          .optional()
      })
      .optional()
  })
)

const settings = lazyZodSchema(() =>
  z.object({
    settings: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        detail: z.array(z.string()),
        value: z.string(),
        // Changes with the value. Nodia refuses a stale one.
        revision: z.string(),
        // Exactly `on` and `off` is a switch.
        choices: z.array(z.object({ value: z.string(), label: z.string() }))
      })
    ),
    problem: z.string().optional()
  })
)

export const nodiaInventory = lazyZodSchema(() =>
  z.object({
    error: z.boolean(),
    failures: z.array(z.object({ remediation: z.string() })).optional(),
    pending: z.array(z.string()).optional(),
    unavailable: z.boolean().optional(),
    policy: z.object({ idleMs: z.number().positive(), windowMs: z.number().positive() }),
    // Timers are set from this, so a zero would ask Nodia again without a pause.
    nextTickMs: z.number().int().min(1000).max(2147483647).nullable(),
    machines: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        // What a person called the workspace, when whoever made it said so.
        label: z.string().optional(),
        workspaceId: z.string(),
        current: z.boolean().optional(),
        previousInstance: z.string().optional(),
        // Present while the VM can be reached.
        sshCommand: z.string().optional(),
        warning: z.enum(['idle', 'limit']).optional(),
        canExtend: z.boolean(),
        state: z.string(),
        stateLabel: z.string(),
        cpu: z.number(),
        memoryGb: z.number(),
        diskGb: z.number(),
        hourly: z.number(),
        totalUsd: z.number().optional(),
        // When it pauses, whichever limit comes first.
        deadline: z.number().optional(),
        limitAt: z.number().optional(),
        // Nodia sets canPause, canRecover and canDestroy together: this computer manages the VM.
        canPause: z.boolean()
      })
    )
  })
)

const device = () =>
  z.object({
    device: z.string(),
    label: z.string(),
    scopes: z.array(z.string()),
    until: z.number(),
    revocation: z.enum(['pending', 'acknowledged']).optional()
  })
const nothing = lazyZodSchema(() => z.unknown().transform(() => null))

/** What the renderer may ask of Nodia directly, and what Orca reads from each answer. */
export const nodiaResults = {
  'setup.status': status,
  'setup.updateRelay': status,
  'auth.login': status,
  'auth.logout': status,
  'settings.list': settings,
  'settings.set': settings,
  'access.capabilities': lazyZodSchema(() => z.object({ pairing: z.string() })),
  'access.devices.list': lazyZodSchema(() => z.array(device())),
  // Unlisted fields are dropped. That is how the invitation link stays in the main process.
  'access.pair.start': lazyZodSchema(() =>
    z.object({
      invitation: z.string(),
      expiresAt: z.number(),
      qr: z.object({ size: z.number().positive(), path: z.string() }),
      preview: z.array(
        z.object({
          workspace: z.string(),
          label: z.string(),
          state: z.string(),
          reason: z.string().optional()
        })
      )
    })
  ),
  'access.pair.status': lazyZodSchema(() =>
    z.object({
      state: z.string(),
      candidate: z
        .object({ label: z.string(), platform: z.string(), verification: z.string() })
        .optional()
    })
  ),
  'access.pair.cancel': nothing,
  'access.pair.approve': lazyZodSchema(() =>
    z.object({ replication: z.object({ independentCopy: z.boolean() }) })
  ),
  'access.devices.revoke': nothing
}

export const nodiaFleetMethods = [
  'workspace.list',
  'fleet.tick',
  'fleet.pauseAll',
  'fleet.pause',
  'fleet.extend',
  'fleet.reconnect',
  'fleet.destroy'
] as const
export type NodiaFleetMethod = (typeof nodiaFleetMethods)[number]

type Inventory = z.infer<typeof nodiaInventory>
export type NodiaPolicy = Inventory['policy']
export type NodiaMachine = Omit<Inventory['machines'][number], 'workspaceId'> & {
  nodiaWorkspaceId: string
  /** No workspace of this Orca holds the VM. */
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

export type NodiaAgent = 'claude' | 'codex'
/** Whether the logins selected in Orca go into the VM, for the accounts `revision` stands for. */
export type NodiaAccess = { share: boolean; revision: string }
/** What the person chose and saw before Create. Nodia checks the size and the approval. */
export type NodiaLaunch = {
  size?: string
  approval?: string
  awayMs?: number
  access?: NodiaAccess
}

export type NodiaStatus = z.infer<typeof status>
export type NodiaSetting = z.infer<typeof settings>['settings'][number]
export type NodiaResults = {
  [M in keyof typeof nodiaResults]: z.infer<(typeof nodiaResults)[M]>
} & Record<NodiaFleetMethod, NodiaFleetResult> & {
    /** Orca's own: Nodia is bundled and can run here. */
    available: null
    'auth.cancel': null
    'credentials.preferences': { access: NodiaAccess }
    'credentials.reconnect': null
  }
export type NodiaMethod = keyof NodiaResults
/** `remediation` is Nodia's sentence for the person. Without one, `code` names what stopped Orca. */
export type NodiaFailure = { ok: false; error: { code: string; remediation?: string } }
export type NodiaReply<M extends NodiaMethod = NodiaMethod> =
  | { ok: true; result: NodiaResults[M] }
  | NodiaFailure
export type NodiaApi = <M extends NodiaMethod>(request: {
  method: M
  [field: string]: unknown
}) => Promise<NodiaReply<M>>
