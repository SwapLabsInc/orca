import { app } from 'electron'
import {
  nodiaPhoneRequest,
  nodiaPhoneResults,
  type NodiaPhoneReply
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-phone-access'
import { isNodiaRecipeId } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { listEphemeralVmRuntimesAsync } from '#shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtime-store-async'
import { callNodia } from './nodia-client'

type Labels = { workspace: string; label: string }[]

// Nodia only knows Orca's machines by a hash, so it needs the names people gave them.
async function names(): Promise<Labels> {
  const labels = new Map<string, string>()
  for (const vm of await listEphemeralVmRuntimesAsync(app.getPath('userData'))) {
    const workspace = vm.recipeResult?.userData?.workspaceId
    const label = vm.workspaceName
      ?.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
      .trim()
      .slice(0, 80)
      .trim()
    if (
      isNodiaRecipeId(vm.recipeId) &&
      vm.status !== 'cleaned' &&
      typeof workspace === 'string' &&
      /^ws-[a-f0-9]{24}$/.test(workspace) &&
      label
    ) {
      labels.set(workspace, label)
    }
  }
  return Array.from(labels, ([workspace, label]) => ({ workspace, label })).slice(0, 256)
}

async function capabilities() {
  const reply = await callNodia({ method: 'access.capabilities' }, 15_000)
  // An older Nodia answers with an error, and then there is nothing to offer.
  return reply.ok ? nodiaPhoneResults.capabilities.parse(reply.result) : undefined
}

const pairingMs = 60_000
const syncMs = 5 * 60_000

export async function runNodiaPhoneAccess(input: unknown): Promise<NodiaPhoneReply> {
  const parsed = nodiaPhoneRequest.safeParse(input)
  if (!parsed.success) {
    return { ok: false }
  }
  const request = parsed.data
  async function call<T>(
    body: { method: string; [key: string]: unknown },
    timeoutMs: number,
    then: (result: unknown) => T
  ): Promise<T | { ok: false; message?: string }> {
    const reply = await callNodia(body, timeoutMs)
    return reply.ok ? then(reply.result) : { ok: false, message: reply.error.remediation }
  }
  const devices = () =>
    call({ method: 'access.devices.list' }, 15_000, (result) => ({
      ok: true as const,
      devices: nodiaPhoneResults.devices.parse(result)
    }))
  try {
    switch (request.action) {
      case 'status': {
        const known = await capabilities()
        if (!known) {
          return { ok: false }
        }
        const listed = await devices()
        return 'devices' in listed
          ? { ...listed, configured: Boolean(known.relay && known.app) }
          : listed
      }
      case 'start': {
        const labels = await names()
        return await call(
          {
            method: 'access.pair.start',
            relay: request.relay || undefined,
            app: request.app || undefined,
            labels,
            ...(request.include === 'all'
              ? { include: 'all' }
              : { include: 'selected', workspaces: labels.map((l) => l.workspace) })
          },
          pairingMs,
          (result) => ({ ok: true as const, ...nodiaPhoneResults.started.parse(result) })
        )
      }
      case 'poll':
        return await call(
          { method: 'access.pair.status', invitation: request.invitation },
          15_000,
          (result) => ({ ok: true as const, ...nodiaPhoneResults.polled.parse(result) })
        )
      case 'cancel':
        return await call(
          { method: 'access.pair.cancel', invitation: request.invitation },
          15_000,
          () => ({ ok: true as const })
        )
      case 'approve':
        return await call(
          {
            method: 'access.pair.approve',
            invitation: request.invitation,
            verification: request.verification,
            scopes: request.open ? ['inventory', 'attach'] : ['inventory'],
            ...(request.open ? { acceptShellAccess: true } : {})
          },
          syncMs,
          (result) => ({
            ok: true as const,
            independentCopy: nodiaPhoneResults.approved.parse(result).replication.independentCopy
          })
        )
      case 'revoke': {
        const revoked = await call(
          { method: 'access.devices.revoke', device: request.device },
          syncMs,
          () => undefined
        )
        return revoked ?? (await devices())
      }
    }
  } catch {
    // Never pass the error on or log it: a parse failure can quote output that held an invitation.
    return { ok: false }
  }
}

let sent = ''
let pending: ReturnType<typeof setTimeout> | undefined
async function sendNames() {
  const labels = await names()
  const next = JSON.stringify(labels)
  if (next === sent || !(await capabilities())?.enabled) {
    return
  }
  const reply = await callNodia({ method: 'access.enroll', labels }, syncMs)
  if (reply.ok) {
    sent = next
  }
}
/** Tells Nodia what its machines are called after one was created, renamed or removed. */
export function scheduleNodiaPhoneNames(): void {
  clearTimeout(pending)
  pending = setTimeout(() => void sendNames().catch(() => {}), 10_000)
  pending.unref()
}
