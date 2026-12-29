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

export async function runNodiaSetup(input: unknown): Promise<NodiaResult> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return { error: 'platform' }
  }
  const request = nodiaRequest.safeParse(input)
  if (!request.success) {
    return { error: 'failed' }
  }
  // A repository can declare any recipe ID. Only run the app's own trusted bundle here.
  const bundle = join(
    app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'dist'),
    'nodia',
    'nodia.cjs'
  )
  try {
    await access(bundle)
  } catch {
    return { error: 'missing' }
  }
  if (configuring) {
    return { error: 'busy' }
  }
  const { action } = request.data
  const key = request.data.action === 'setup' ? request.data.token : undefined
  const args = {
    status: ['status'],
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
  try {
    const result = await runProcess({
      program: 'node',
      args: [bundle, ...args[action], '--json'],
      cwd: homedir(),
      env,
      input: key,
      maxOutputBytes: 8192,
      timeoutMs: action === 'prepare' ? 35 * 60_000 : write ? 9 * 60_000 : 45_000
    })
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
      return { error: action === 'prepare' ? 'image' : 'failed' }
    }
    return { status: nodiaStatus.parse(JSON.parse(result.stdout)) }
  } catch {
    return { error: 'failed' }
  } finally {
    if (write) {
      configuring = false
    }
  }
}
