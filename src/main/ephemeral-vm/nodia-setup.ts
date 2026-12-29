import { app } from 'electron'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import {
  nodiaRequest,
  nodiaStatus,
  type NodiaResult
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-setup'

let configuring = false
let login: { id: string; controller: AbortController } | undefined

export function nodiaBundle(): string {
  // A repository can declare any recipe ID. Only run the app's own trusted bundle here.
  return join(
    app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'dist'),
    'nodia',
    'nodia.cjs'
  )
}

export async function runNodiaSetup(input: unknown): Promise<NodiaResult> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return { error: 'platform' }
  }
  const request = nodiaRequest.safeParse(input)
  if (!request.success) {
    return { error: 'failed' }
  }
  const bundle = nodiaBundle()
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
  const key =
    request.data.action === 'setup' || request.data.action === 'login'
      ? request.data.token
      : undefined
  const browser = action === 'login' && !key
  const disconnect = request.data.action === 'login' && request.data.disconnect
  const args = {
    status: ['status'],
    login: [
      'login',
      'tenki',
      browser ? '--browser' : '--token-stdin',
      ...(disconnect ? ['--stop-hub'] : [])
    ],
    setup: ['setup', '--accept-plugin', ...(key ? ['--token-stdin'] : [])],
    prepare: ['setup', '--accept-plugin', '--prepare'],
    logout: ['logout', 'tenki', '--stop-hub']
  }
  const env = { ...process.env }
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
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
    const result = await runProcess({
      program: 'node',
      args: [bundle, ...args[action], '--json'],
      cwd: homedir(),
      env,
      input: key,
      signal,
      maxOutputBytes: 8192,
      timeoutMs: action === 'prepare' ? 35 * 60_000 : write ? 9 * 60_000 : 45_000
    })
    if (signal?.aborted) {
      return { error: 'cancelled' }
    }
    if (result.code !== 0) {
      const error = result.stderr
      if (/verify the key|verify Tenki/.test(error)) {
        return { error: 'key' }
      }
      if (/keyring|keychain/i.test(error)) {
        return { error: 'vault' }
      }
      if (/install AgentBox|register the Luxor/.test(error)) {
        return { error: 'install' }
      }
      if (/hub/i.test(error)) {
        return { error: 'hub' }
      }
      return { error: browser ? 'browser' : action === 'prepare' ? 'image' : 'failed' }
    }
    return { status: nodiaStatus.parse(JSON.parse(result.stdout)) }
  } catch {
    return { error: 'failed' }
  } finally {
    if (write) {
      login = undefined
      configuring = false
    }
  }
}
