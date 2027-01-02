#!/usr/bin/env node
// LOCAL: serves this checkout's UI with hot reload to an Orca client on another computer.
// Usage and limits: docs/reference/swaplabs-dev-live.md

import { execFileSync } from 'node:child_process'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { createServer } from 'vite'
import {
  parsePortValue,
  pickInstancePort
} from './development/instance-isolation/dev-instance-isolation.mjs'

const LOOPBACK = '127.0.0.1'
// The tailnet policy lets teammates reach dev VMs on ports 3000-3999 only.
const PORT_RANGE = { base: 3100, spread: 800 }
const USAGE = `Usage: pnpm dev:live [--host <ip>] [--port <port>]
       pnpm dev:live --desktop [--port <port>]

Default    Serve the web client on this computer's Tailscale address, for any browser.
--desktop  Serve the desktop UI on ${LOOPBACK}, for a desktop app that reaches it over SSH.`

const repoRoot = path.resolve(import.meta.dirname, '../..')

function fail(message) {
  console.error(`[dev:live] ${message}\n\n${USAGE}`)
  process.exit(2)
}

function readOptions() {
  try {
    return parseArgs({
      options: {
        desktop: { type: 'boolean', default: false },
        host: { type: 'string' },
        port: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false }
      }
    }).values
  } catch (error) {
    return fail(error.message)
  }
}

function tailscaleAddress() {
  try {
    const output = execFileSync('tailscale', ['ip', '-4'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000
    })
    return output.trim().split('\n')[0]
  } catch {
    return fail('No Tailscale address found. Connect Tailscale, or pass --host <ip>.')
  }
}

function canListen(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)))
  })
}

// Vite starts an editor on this computer for any request to this path, without a login.
const refuseOpenInEditor = {
  name: 'swaplabs-refuse-open-in-editor',
  configureServer(server) {
    server.middlewares.use('/__open-in-editor', (_request, response) => {
      response.statusCode = 403
      response.end()
    })
  }
}

async function desktopRendererConfig() {
  const { resolveConfig } = await import('electron-vite')
  process.env.NODE_ENV_ELECTRON_VITE = 'development'
  const { config } = await resolveConfig({ root: repoRoot }, 'serve', 'development')
  return config.renderer
}

function printWebInstructions({ network, local }) {
  // Vite's own URLs are reachable and well formed for wildcard and IPv6 hosts too.
  const url = new URL('web-index.html', network[0] ?? local[0])
  const cli = process.platform === 'linux' ? 'orca-ide' : 'orca'
  console.log(`
[dev:live] Open ${url}
[dev:live] First visit: run \`${cli} pair --address ${url.hostname}\` here and paste its link there.
           For an Orca server on another computer, run it there with that computer's address.`)
}

function printDesktopInstructions(port) {
  console.log(`
[dev:live] Desktop UI ready. On the computer that shows the window, keep this running:
  ssh -N -o ExitOnForwardFailure=yes -L ${port}:${LOOPBACK}:${port} ${os.hostname()}
[dev:live] Then, in an Orca checkout in a second terminal:
  ELECTRON_RENDERER_URL=http://${LOOPBACK}:${port} pnpm start`)
}

const options = readOptions()
if (options.help) {
  console.log(USAGE)
  process.exit(0)
}
if (options.desktop && options.host) {
  fail('--desktop always serves on loopback, because its page controls the desktop app.')
}
const host = options.desktop ? LOOPBACK : (options.host ?? tailscaleAddress())
// A browser keeps its pairing per address and port, so each checkout and mode gets a stable port.
const port =
  options.port === undefined
    ? await pickInstancePort(`${repoRoot}:${options.desktop}`, PORT_RANGE, (candidate) =>
        canListen(candidate, host)
      )
    : parsePortValue(options.port)
if (port === null) {
  fail(options.port === undefined ? `No free port on ${host}.` : `Invalid port: ${options.port}`)
}

const config = options.desktop
  ? await desktopRendererConfig()
  : { configFile: path.join(repoRoot, 'config/vite.web.config.ts') }
const server = await createServer({
  ...config,
  plugins: [...(config.plugins ?? []), refuseOpenInEditor],
  server: { ...config.server, host, port, strictPort: true }
})
await server.listen().catch((error) => fail(error.message))
if (options.desktop) {
  printDesktopInstructions(port)
} else {
  printWebInstructions(server.resolvedUrls)
}
