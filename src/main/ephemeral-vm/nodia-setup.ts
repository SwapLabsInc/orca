import { luxorRecipe } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { access } from 'node:fs/promises'
import { appNodiaPaths, callNodia } from './nodia-client'
import {
  nodiaRequest,
  nodiaStatus,
  type NodiaResult
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-setup'

let configuring = false
let login: { id: string; controller: AbortController } | undefined

export async function bundledLuxorRecipe() {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return null
  }
  try {
    const paths = appNodiaPaths()
    await Promise.all([access(paths.ORCA_NODIA_CLI), access(paths.ORCA_NODIA_RECIPE)])
    return luxorRecipe
  } catch {
    return null
  }
}

export async function runNodiaSetup(input: unknown): Promise<NodiaResult> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return { error: 'platform' }
  }
  const request = nodiaRequest.safeParse(input)
  if (!request.success) {
    return { error: 'failed' }
  }
  const bundle = appNodiaPaths().ORCA_NODIA_CLI
  const { action } = request.data
  if (action === 'cancelLogin') {
    if (login?.id === request.data.id) {
      login.controller.abort()
    }
    return { error: 'cancelled' }
  }
  if (configuring) {
    return { error: 'busy' }
  }
  const data = request.data
  const command =
    data.action === 'updateRelay'
      ? { method: 'setup.updateRelay', approval: data.approval, acceptDisconnect: true }
      : data.action === 'acceleration'
        ? {
            method: 'setup.acceleration',
            revision: data.revision,
            acceptProxyAndCharges: data.acceptProxyAndCharges
          }
        : data.action === 'login'
          ? {
              method: 'auth.login',
              login: data.token ? { token: data.token } : { browser: true },
              disconnect: data.disconnect
            }
          : data.action === 'setup'
            ? { method: 'setup.install', acceptPlugin: true, token: data.token }
            : data.action === 'prepare'
              ? { method: 'setup.prepare', acceptPlugin: true, acceptCharges: true }
              : data.action === 'logout'
                ? { method: 'auth.logout', disconnect: true }
                : { method: 'setup.status' }
  const write = action !== 'status'
  if (write) {
    configuring = true
  }
  if (request.data.action === 'login') {
    login = { id: request.data.id, controller: new AbortController() }
  }
  try {
    try {
      await access(bundle)
    } catch {
      return { error: 'missing' }
    }
    const signal = action === 'login' ? login?.controller.signal : undefined
    const result = await callNodia(
      command,
      action === 'prepare' ? 35 * 60_000 : write ? 9 * 60_000 : 45_000,
      signal
    )
    if (signal?.aborted) {
      return { error: 'cancelled' }
    }
    if (!result.ok) {
      const { code } = result.error
      switch (code) {
        case 'key':
        case 'browser':
        case 'hub':
        case 'vault':
        case 'node_version':
        case 'provider':
        case 'install':
        case 'image':
        case 'platform':
        case 'busy':
          return { error: code }
        default:
          return { error: 'failed' }
      }
    }
    return { status: nodiaStatus.parse(result.result) }
  } catch {
    return {
      error: action === 'login' && login?.controller.signal.aborted ? 'cancelled' : 'failed'
    }
  } finally {
    if (write) {
      login = undefined
      configuring = false
    }
  }
}
