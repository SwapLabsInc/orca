import { isNodiaRecipeId } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { app } from 'electron'
import { access } from 'node:fs/promises'
import {
  nodiaFleetRequest,
  nodiaInventory,
  type NodiaFleetRequest,
  type NodiaFleetResult
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-fleet'
import { listEphemeralVmRuntimesAsync } from '#shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtime-store-async'
import {
  ephemeralVmRuntimesVersion,
  notifyEphemeralVmRuntimesChanged
} from '#shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtime-store-events'
import type { EphemeralVmRuntimeRecord } from '#shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtimes'
import { disconnectRuntimeOwnedSshTarget } from './runtime-ssh'
import { appNodiaPaths, callNodia } from './nodia-client'

type OnPaused = (runtimeId: string) => void

async function runtimes() {
  const version = ephemeralVmRuntimesVersion()
  const records = await listEphemeralVmRuntimesAsync(app.getPath('userData'))
  if (version !== ephemeralVmRuntimesVersion()) {
    throw new Error('VM ownership changed during lookup')
  }
  const owners = new Map<string, EphemeralVmRuntimeRecord>()
  for (const record of records) {
    const id = record.recipeResult?.userData?.id
    if (isNodiaRecipeId(record.recipeId) && record.status !== 'cleaned' && typeof id === 'string') {
      owners.set(id, record)
    }
  }
  return owners
}

function protectedOwner(owner: EphemeralVmRuntimeRecord | undefined) {
  return Boolean(
    owner &&
    (owner.workspaceId ||
      owner.status === 'provisioning' ||
      owner.status === 'cleanup_pending' ||
      Date.now() - owner.createdAt < 60_000)
  )
}

// Retry failed input once, against the same instance even if its workspace has moved.
let retry = new Set<string>()

async function execute(request: NodiaFleetRequest, onPaused: OnPaused): Promise<NodiaFleetResult> {
  try {
    await access(appNodiaPaths().ORCA_NODIA_CLI)
  } catch {
    return { unavailable: true, machines: [] }
  }
  const previous = await runtimes()
  const fresh = new Set<string>()
  const active: string[] = []
  if (request.action === 'tick') {
    for (const [id, record] of previous) {
      if (!record.workspaceId || !['running', 'suspend_failed'].includes(record.status)) {
        continue
      }
      if (request.active.includes(record.workspaceId)) {
        fresh.add(id)
      }
      if (fresh.has(id) || retry.has(id)) {
        active.push(id)
      }
    }
    retry = fresh
  }
  const input =
    request.action === 'tick'
      ? { method: 'fleet.tick', known: previous.size > 0, active }
      : request.action === 'list'
        ? { method: 'workspace.list', known: previous.size > 0 }
        : !('id' in request)
          ? { method: 'fleet.pauseAll' }
          : {
              method: `fleet.${request.action}`,
              id: request.id,
              limitAt: 'limitAt' in request ? request.limitAt : undefined
            }
  if (
    (request.action === 'destroy' || request.action === 'reconnect') &&
    protectedOwner(previous.get(request.id))
  ) {
    return { error: true, machines: [] }
  }
  const response = await callNodia(
    input,
    request.action === 'tick' || request.action === 'list' ? 45_000 : 6 * 60_000
  ).catch((error: unknown) => {
    if (
      request.action === 'tick' &&
      !previous.size &&
      error instanceof Error &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      return undefined
    }
    throw error
  })
  if (!response) {
    return { machines: [], unavailable: true }
  }
  if (!response.ok) {
    return { machines: [], error: true }
  }
  const { machines, error, pending, nextTickMs, policy, unavailable } = nodiaInventory.parse(
    response.result
  )
  if (request.action === 'tick') {
    retry = new Set(pending?.filter((id) => fresh.has(id)))
  }
  const current = await runtimes()
  const rows = machines.map(({ workspaceId: nodiaWorkspaceId, ...vm }) => {
    const owner = current.get(vm.id)
    const workspaceId = owner?.workspaceId
    const orphan = !protectedOwner(owner)
    if (
      owner &&
      vm.state === 'PAUSED' &&
      ['running', 'suspend_failed'].includes(owner.status) &&
      owner.updatedAt === previous.get(vm.id)?.updatedAt &&
      owner.id === previous.get(vm.id)?.id
    ) {
      onPaused(owner.id)
      if (owner.connectionMode === 'ssh') {
        void disconnectRuntimeOwnedSshTarget(owner.sshTargetId).catch(() => undefined)
      }
    }
    const sshCommand =
      orphan && request.action === 'reconnect' && request.id === vm.id && !error
        ? vm.sshCommand
        : undefined
    return {
      ...vm,
      nodiaWorkspaceId,
      windowMs: policy.windowMs,
      workspaceId,
      orphan,
      sshCommand,
      name: owner?.workspaceName || vm.name,
      canDestroy: orphan && vm.canDestroy,
      canRecover: orphan && vm.canRecover
    }
  })
  // A recovered VM has no attached workspace whose status change would wake the monitor.
  if (request.action === 'reconnect' && rows.some((vm) => vm.sshCommand)) {
    notifyEphemeralVmRuntimesChanged()
  }
  return { machines: rows, error, nextTickMs, policy, unavailable }
}

let queue = Promise.resolve()
export async function runNodiaFleet(input: unknown, onPaused: OnPaused): Promise<NodiaFleetResult> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return { machines: [], unavailable: true }
  }
  const parsed = nodiaFleetRequest.safeParse(input)
  if (!parsed.success) {
    return { machines: [], error: true }
  }
  const result = queue
    .then(() => execute(parsed.data, onPaused))
    .catch(() => ({ machines: [], error: true }))
  queue = result.then(() => undefined)
  return result
}
