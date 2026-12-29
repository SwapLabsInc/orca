#!/usr/bin/env node
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { text } from 'node:stream/consumers'

const { ORCA_VM_MODE: mode, ORCA_VM_INSTANCE_ID: instance } = process.env
if (!instance || !['create', 'suspend', 'resume', 'destroy'].includes(mode)) {
  throw new Error('Missing or invalid Orca recipe context')
}

const name = `orca-${createHash('sha256').update(instance).digest('hex')}`
const bundle = process.env.ORCA_NODIA_CLI
const request = {
  target: { name },
  method: `workspace.${mode === 'suspend' ? 'pause' : mode}`
}
if (mode === 'create') {
  if (process.env.ORCA_NODIA_TRUSTED === '1') {
    request.trustedRepository = true
  }
  request.size = process.env.ORCA_NODIA_SIZE || undefined
  request.operationId = name
  const approval = process.env.ORCA_NODIA_APPROVAL
  if (approval) {
    request.setup = { approval, acceptPlugin: true, acceptCharges: true }
  }
} else {
  const payload = JSON.parse(await text(process.stdin))
  if (payload.schemaVersion !== 1 || payload.mode !== mode || payload.instanceId !== instance) {
    throw new Error('Mismatched Orca lifecycle request')
  }
  if (!payload.recipeResult && mode === 'destroy') {
    request.method = 'workspace.cancel'
    request.operationId = name
  } else {
    const data = payload.recipeResult?.userData
    if (typeof data?.id !== 'string' || !data.id) {
      throw new Error('Missing Nodia instance ID')
    }
    request.expected = data.id
    // Older records resolve by their original name until the next successful resume.
    if (data.workspaceId) {
      request.target = { workspaceId: data.workspaceId }
    }
  }
}

const cli = resolve(bundle ?? 'dist/nodia/nodia.cjs')
const { nodeClient } = createRequire(import.meta.url)(cli)
const controller = new AbortController()
process.once('SIGTERM', () => controller.abort())
process.once('SIGINT', () => controller.abort())
const result = await nodeClient(cli, {
  signal: controller.signal,
  ...(request.setup ? { timeoutMs: 50 * 60_000, onProgress: (line) => console.error(line) } : {})
})(request).catch((error) => {
  console.error(error.message)
  process.exit(1)
})
if (mode === 'create' || mode === 'resume') {
  const { instanceId: id, workspaceId, directory, ssh } = result
  if (typeof id !== 'string' || !id || typeof workspaceId !== 'string' || !workspaceId) {
    throw new Error('Missing Nodia workspace ID')
  }
  console.log(
    JSON.stringify({
      schemaVersion: 1,
      connection: {
        type: 'ssh',
        projectRoot: directory,
        target: {
          label: name,
          host: ssh.host,
          port: ssh.port,
          username: ssh.user,
          identityFile: ssh.identityFile,
          identitiesOnly: true,
          proxyCommand: ssh.proxyCommand
        }
      },
      userData: { id, workspaceId, accessScope: result.accessScope }
    })
  )
}
