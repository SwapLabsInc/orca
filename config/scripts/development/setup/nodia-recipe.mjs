#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { text } from 'node:stream/consumers'

const { ORCA_VM_MODE: mode, ORCA_VM_INSTANCE_ID: instance } = process.env
if (!instance || !['create', 'suspend', 'resume', 'destroy'].includes(mode)) {
  throw new Error('Missing or invalid Orca recipe context')
}

const name = `orca-${createHash('sha256').update(instance).digest('hex')}`
const bundle = process.env.ORCA_NODIA_CLI
const args = [
  bundle && existsSync(bundle) ? bundle : 'dist/nodia/nodia.cjs',
  mode === 'suspend' ? 'pause' : mode,
  name
]
if (mode === 'create') {
  const size = process.env.ORCA_NODIA_SIZE ?? 'medium'
  if (!['small', 'medium', 'large'].includes(size)) {
    throw new Error('Invalid Tenki VM size')
  }
  args.push('--size', size)
} else {
  const payload = JSON.parse(await text(process.stdin))
  if (payload.schemaVersion !== 1 || payload.mode !== mode || payload.instanceId !== instance) {
    throw new Error('Mismatched Orca lifecycle request')
  }
  // A cancelled create can need cleanup before it has returned an ID.
  if (payload.recipeResult || mode !== 'destroy') {
    const id = payload.recipeResult?.userData?.id
    if (typeof id !== 'string' || !id) {
      throw new Error('Missing Nodia workspace ID')
    }
    args.push('--expect', id)
  }
}

const output = execFileSync(process.execPath, args, {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit']
})
if (mode === 'create' || mode === 'resume') {
  const { id, directory, ssh } = JSON.parse(output)
  if (typeof id !== 'string' || !id) {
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
      userData: { id }
    })
  )
}
