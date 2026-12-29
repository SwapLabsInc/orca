import { isNodiaRecipeId } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { app } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { access, readdir } from 'node:fs/promises'
import { runProcess } from '@orca/process-host'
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
import { nodiaBundle } from './nodia-setup'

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

function command(bundle: string, name: string, id: string) {
  return `node '${bundle.replaceAll("'", "'\\''")}' attach ${name} --expect ${id}`
}

async function execute(request: NodiaFleetRequest, onPaused: OnPaused): Promise<NodiaFleetResult> {
  const bundle = nodiaBundle()
  try {
    await Promise.all([access(bundle), access(join(homedir(), '.nodia'))])
  } catch {
    return { unavailable: true, machines: [] }
  }
  const previous = await runtimes()
  const local = await readdir(join(homedir(), '.nodia'))
  const hasMachines = local.some((name) => /^nodia-[a-f0-9]{24}$/.test(name))
  if (!hasMachines && !previous.size && !local.includes('runtime')) {
    return { machines: [], unavailable: true }
  }
  const input =
    request.action === 'tick'
      ? {
          action: 'tick',
          active: Array.from(previous).flatMap(([id, record]) =>
            record.workspaceId &&
            request.active.includes(record.workspaceId) &&
            ['running', 'suspend_failed'].includes(record.status)
              ? [id]
              : []
          )
        }
      : request
  if (
    (request.action === 'destroy' || request.action === 'reconnect') &&
    protectedOwner(previous.get(request.id))
  ) {
    return { error: true, machines: [] }
  }
  const env = { ...process.env }
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  const result = await runProcess({
    program: 'node',
    args: [bundle, 'fleet', '--stdin'],
    env,
    cwd: homedir(),
    input: JSON.stringify(input),
    timeoutMs: request.action === 'tick' || request.action === 'list' ? 45_000 : 6 * 60_000,
    maxOutputBytes: 1024 * 1024
  })
  if (result.code !== 0) {
    if (!hasMachines && !previous.size && request.action === 'tick') {
      return { machines: [], unavailable: true }
    }
    return { machines: [], error: true }
  }
  const { machines, error } = nodiaInventory.parse(JSON.parse(result.stdout))
  const current = await runtimes()
  const rows = machines.map((vm) => {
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
      orphan &&
      request.action === 'reconnect' &&
      request.id === vm.id &&
      vm.state === 'RUNNING' &&
      !error
        ? command(bundle, vm.name, vm.id)
        : undefined
    return {
      ...vm,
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
  return { machines: rows, error }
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
