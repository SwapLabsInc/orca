import { isNodiaRecipeId } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import {
  nodiaInventory,
  type NodiaFleetMethod,
  type NodiaReply
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { listEphemeralVmRuntimesAsync } from '#shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtime-store-async'
import {
  ephemeralVmRuntimesVersion,
  notifyEphemeralVmRuntimesChanged
} from '#shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtime-store-events'
import { updateEphemeralVmRuntimeStatus } from '#shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtime-store'
import type { EphemeralVmRuntimeRecord } from '#shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtimes'
import { disconnectRuntimeOwnedSshTarget } from './runtime-ssh'
import { callNodia, nodiaUnavailable } from './nodia-client'

type Request = { method: NodiaFleetMethod; [field: string]: unknown }
type Reply = NodiaReply<NodiaFleetMethod>

async function runtimes() {
  const version = ephemeralVmRuntimesVersion()
  const records = await listEphemeralVmRuntimesAsync(getAppEnvironment().getPath('userData'))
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

// A VM that Nodia paused by itself, with the result to store when it also replaced the instance.
type Paused = {
  owner: EphemeralVmRuntimeRecord
  recipeResult?: EphemeralVmRuntimeRecord['recipeResult']
}

// Retry failed input once, against the same instance even if its workspace has moved.
let retry = new Set<string>()

function reconcileReplacements(
  machines: ReturnType<typeof nodiaInventory.parse>['machines'],
  previous: Map<string, EphemeralVmRuntimeRecord>,
  current: Map<string, EphemeralVmRuntimeRecord>
): Paused[] {
  const paused: Paused[] = []
  // Reconcile a lost restore reply only against the exact predecessor, never a reused name.
  for (const vm of machines) {
    if (!vm.current || !vm.previousInstance || current.has(vm.id)) {
      continue
    }
    const prior = current.get(vm.previousInstance)
    const result = prior?.recipeResult
    if (
      !prior ||
      !result ||
      prior.status !== 'suspended' ||
      !prior.workspaceId ||
      prior.id !== previous.get(vm.previousInstance)?.id ||
      prior.updatedAt !== previous.get(vm.previousInstance)?.updatedAt ||
      (result.userData?.workspaceId != null && result.userData.workspaceId !== vm.workspaceId)
    ) {
      continue
    }
    paused.push({
      owner: prior,
      recipeResult: {
        ...result,
        userData: { ...result.userData, workspaceId: vm.workspaceId, id: vm.id }
      }
    })
    current.delete(vm.previousInstance)
    current.set(vm.id, prior)
  }
  return paused
}

async function execute(request: Request): Promise<Reply> {
  if (await nodiaUnavailable()) {
    return { ok: true, result: { unavailable: true, machines: [] } }
  }
  const { method } = request
  const target = typeof request.id === 'string' ? request.id : ''
  const previous = await runtimes()
  const fresh = new Set<string>()
  const active: string[] = []
  const tick = method === 'fleet.tick'
  if (tick) {
    // The window reports workspaces. Nodia knows instances.
    const working = Array.isArray(request.active) ? request.active : []
    for (const [id, record] of previous) {
      if (!record.workspaceId || !['running', 'suspend_failed'].includes(record.status)) {
        continue
      }
      if (working.includes(record.workspaceId)) {
        fresh.add(id)
      }
      if (fresh.has(id) || retry.has(id)) {
        active.push(id)
      }
    }
    retry = fresh
  }
  if (
    (method === 'fleet.destroy' || method === 'fleet.reconnect') &&
    protectedOwner(previous.get(target))
  ) {
    return { ok: false, error: { code: 'failed' } }
  }
  const reading = tick || method === 'workspace.list'
  const known = previous.size > 0
  const response = await callNodia(
    reading ? { method, known, ...(tick ? { active } : {}) } : request,
    reading ? 45_000 : 6 * 60_000
  ).catch((error: unknown) => {
    if (tick && !known && error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined
    }
    throw error
  })
  if (!response) {
    return { ok: true, result: { machines: [], unavailable: true } }
  }
  if (!response.ok) {
    return { ok: false, error: response.error }
  }
  const { machines, error, failures, pending, nextTickMs, policy, unavailable } =
    nodiaInventory.parse(response.result)
  if (tick) {
    retry = new Set(pending?.filter((id) => fresh.has(id)))
  }
  // Read again: a VM created while Nodia answered would otherwise look unattached.
  const current = await runtimes()
  const paused = reconcileReplacements(machines, previous, current)
  const rows = machines.map(({ workspaceId: nodiaWorkspaceId, label, ...vm }) => {
    const owner = current.get(vm.id)
    const orphan =
      !protectedOwner(owner) &&
      !(vm.current && vm.previousInstance && protectedOwner(current.get(vm.previousInstance)))
    if (
      owner &&
      vm.state === 'PAUSED' &&
      ['running', 'suspend_failed'].includes(owner.status) &&
      owner.updatedAt === previous.get(vm.id)?.updatedAt &&
      owner.id === previous.get(vm.id)?.id
    ) {
      paused.push({ owner })
    }
    return {
      ...vm,
      nodiaWorkspaceId,
      windowMs: policy.windowMs,
      workspaceId: owner?.workspaceId,
      orphan,
      // A workspace's own VM is reached through the workspace.
      sshCommand: orphan ? vm.sshCommand : undefined,
      name: owner?.workspaceName || label || vm.name
    }
  })
  // Their records follow, in the one place that writes the store.
  for (const { owner, recipeResult } of paused) {
    updateEphemeralVmRuntimeStatus(getAppEnvironment().getPath('userData'), owner.id, {
      status: 'suspended',
      ...(recipeResult ? { recipeResult } : {}),
      lifecycleLastError: null
    })
    if (owner.connectionMode === 'ssh') {
      void disconnectRuntimeOwnedSshTarget(owner.sshTargetId).catch(() => undefined)
    }
  }
  // A recovered VM has no attached workspace whose status change would wake the monitor.
  if (
    method === 'fleet.reconnect' &&
    !error &&
    rows.some((vm) => vm.id === target && vm.sshCommand)
  ) {
    notifyEphemeralVmRuntimesChanged()
  }
  return {
    ok: true,
    result: {
      machines: rows,
      error,
      message: failures?.[0]?.remediation,
      nextTickMs,
      policy,
      unavailable
    }
  }
}

let queue = Promise.resolve()
/** Nodia's list of VMs with what only Orca knows: which workspace holds each one. */
export function runNodiaFleet(request: Request): Promise<Reply> {
  const result = queue
    .then(() => execute(request))
    .catch((): Reply => ({ ok: false, error: { code: 'failed' } }))
  queue = result.then(() => undefined)
  return result
}
