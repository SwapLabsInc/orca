#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { text } from 'node:stream/consumers'

const { ORCA_VM_MODE: mode, ORCA_VM_INSTANCE_ID: instance } = process.env
if (!instance || !['create', 'suspend', 'resume', 'destroy'].includes(mode)) {
  throw new Error('Missing or invalid Orca recipe context')
}

const name = `orca-${createHash('sha256').update(instance).digest('hex')}`
const bundle = process.env.ORCA_NODIA_CLI
const request = {
  version: 1,
  target: { name },
  method: `workspace.${mode === 'suspend' ? 'pause' : mode}`
}
if (mode === 'create') {
  request.size = process.env.ORCA_NODIA_SIZE || undefined
  request.operationId = name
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

const output = spawnSync(process.execPath, [bundle ?? 'dist/nodia/nodia.cjs', 'rpc'], {
  encoding: 'utf8',
  input: JSON.stringify(request),
  stdio: ['pipe', 'pipe', 'inherit']
})
if (output.error) {
  throw output.error
}
const reply = JSON.parse(output.stdout)
if (reply.version !== 1 || reply.ok !== true || output.status !== 0) {
  throw new Error(
    reply.version === 1 && reply.error?.code
      ? `Nodia ${reply.error.code}. ${reply.error.remediation}`
      : 'Invalid Nodia response'
  )
}
if (mode === 'create' || mode === 'resume') {
  const { instanceId: id, workspaceId, directory, ssh } = reply.result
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
      userData: { id, workspaceId }
    })
  )
}
