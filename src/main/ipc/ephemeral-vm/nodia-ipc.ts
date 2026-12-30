import {
  nodiaFleetMethods,
  nodiaResults,
  type NodiaFailure,
  type NodiaFleetMethod,
  type NodiaReply
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { isPlainRecord } from '#shared/validation/plain-record'
import { runNodiaCredentials } from '../../ephemeral-vm/nodia-access'
import { callNodia, nodiaUnavailable } from '../../ephemeral-vm/nodia-client'
import { runNodiaFleet } from '../../ephemeral-vm/nodia-fleet'
import { isTrustedNodiaSender } from '../../ephemeral-vm/nodia-sender-trust'
import type { Store } from '../../persistence/loading-store/store'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

type Request = { method: string; [field: string]: unknown }
const failure = (code: string): NodiaFailure => ({ ok: false, error: { code } })

const minute = 60_000
// Everything the renderer may ask Nodia directly, with the time each one gets. Any other method
// of Nodia's, such as workspace.destroy or credentials.install, is refused here.
const direct: Record<keyof typeof nodiaResults, number> = {
  'setup.status': 45_000,
  'setup.updateRelay': 9 * minute,
  'auth.login': 9 * minute,
  'auth.logout': 9 * minute,
  'settings.list': minute,
  'settings.set': minute,
  'access.capabilities': 15_000,
  'access.devices.list': 15_000,
  // The first time it installs its part in a VM and waits for that VM's public address.
  'access.pair.start': 6 * minute,
  'access.pair.status': 15_000,
  'access.pair.cancel': 15_000,
  'access.pair.approve': 5 * minute,
  'access.devices.revoke': 5 * minute
}
const isDirect = (method: string): method is keyof typeof nodiaResults =>
  Object.hasOwn(direct, method)
const isFleet = (request: Request): request is Request & { method: NodiaFleetMethod } =>
  nodiaFleetMethods.some((method) => method === request.method)

// One change to the setup at a time, across windows.
const changes = ['setup.updateRelay', 'auth.login', 'auth.logout']
let changing = false
let login: { id: unknown; controller: AbortController } | undefined

async function ask(request: Request, method: keyof typeof nodiaResults): Promise<NodiaReply> {
  const change = changes.includes(method)
  if (change && changing) {
    return failure('busy')
  }
  // A window names its sign-in so that it can cancel that one and no other.
  const { id, ...unnamed } = request
  const body = method === 'auth.login' ? unnamed : request
  const controller = method === 'auth.login' ? new AbortController() : undefined
  if (change) {
    changing = true
    login = controller && { id, controller }
  }
  try {
    const unavailable = await nodiaUnavailable()
    if (unavailable) {
      return failure(unavailable)
    }
    const reply = await callNodia(
      // Nodia keeps the addresses a start names, so a page names none. The link is a secret that
      // only a phone's camera needs, and the code already carries it.
      method === 'access.pair.start' ? { method, include: 'all', link: false } : body,
      direct[method],
      controller?.signal
    )
    if (controller?.signal.aborted) {
      return failure('cancelled')
    }
    if (!reply.ok) {
      return { ok: false, error: reply.error }
    }
    const result = nodiaResults[method].safeParse(reply.result)
    return result.success ? { ok: true, result: result.data } : failure('failed')
  } catch {
    // Never pass the error on or log it: a parse failure can quote output that held an invitation.
    return failure(controller?.signal.aborted ? 'cancelled' : 'failed')
  } finally {
    if (change) {
      login = undefined
      changing = false
    }
  }
}

export async function runNodia(input: unknown, store: Store): Promise<NodiaReply> {
  if (!isPlainRecord(input) || typeof input.method !== 'string') {
    return failure('failed')
  }
  const request: Request = { ...input, method: input.method }
  if (isFleet(request)) {
    return runNodiaFleet(request)
  }
  if (request.method === 'auth.cancel') {
    if (login && login.id === request.id) {
      login.controller.abort()
    }
    return { ok: true, result: null }
  }
  if (isDirect(request.method)) {
    return ask(request, request.method)
  }
  const unavailable = await nodiaUnavailable()
  if (unavailable) {
    return failure(unavailable)
  }
  // Asked before Luxor is offered at all: Nodia is bundled and can run here.
  if (request.method === 'available') {
    return { ok: true, result: null }
  }
  if (request.method.startsWith('credentials.')) {
    return runNodiaCredentials(request, store).catch(() => failure('failed'))
  }
  return failure('failed')
}

const channel = 'ephemeralVm:nodia'
/** The one channel between the renderer and Nodia. Only an app window's own page may use it. */
export function registerNodiaHandler(store: Store, ipc: IpcHandleRegistrar<typeof channel>): void {
  ipc.handle(channel, async (event, input: unknown) =>
    (await isTrustedNodiaSender(event)) ? runNodia(input, store) : failure('failed')
  )
}
