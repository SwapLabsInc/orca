import { beforeEach, describe, expect, it, vi } from 'vitest'

const { runProcessMock } = vi.hoisted(() => ({ runProcessMock: vi.fn() }))

vi.mock('@orca/process-host', () => ({ runProcess: runProcessMock }))

import { resolveTeamClaudeCoordinator } from './teamclaude-coordinator-status'

const SERVER = 'devservices1.tailfa7aa.ts.net:3456'
const NOT_A_PEER = 'TeamClaude coordinator is not an online tailnet peer'
const PEER = {
  ID: 'nPeer1',
  DNSName: 'devservices1.tailfa7aa.ts.net.',
  Online: true,
  TailscaleIPs: ['100.101.102.103', 'fd7a:115c:a1e0::1']
}

/** What `tailscale status --json` prints for a netmap holding `peers`. */
function tailscaleReports(peers: Record<string, unknown>[], backendState = 'Running'): void {
  const Peer = Object.fromEntries(peers.map((value, index) => [`key${index}`, value]))
  runProcessMock.mockResolvedValue({
    code: 0,
    signal: null,
    stdout: JSON.stringify({ BackendState: backendState, Peer }),
    stderr: '',
    timedOut: false
  })
}

function resolve(server: string): ReturnType<typeof resolveTeamClaudeCoordinator> {
  return resolveTeamClaudeCoordinator(server, new AbortController().signal)
}

// The address this returns is where the operator key is sent.
describe('the TeamClaude coordinator address', () => {
  beforeEach(() => {
    runProcessMock.mockReset()
  })

  it('is the tailnet address the netmap binds to the configured name', async () => {
    tailscaleReports([{ ...PEER, DNSName: 'other.tailfa7aa.ts.net.' }, PEER])

    await expect(resolve(SERVER)).resolves.toEqual({ ip: '100.101.102.103', port: 3456 })
  })

  it.each([
    ['https', 'https://devservices1.tailfa7aa.ts.net'],
    ['credentials', 'http://operator:secret@devservices1.tailfa7aa.ts.net'],
    ['a path', 'devservices1.tailfa7aa.ts.net/teamclaude'],
    ['a name outside the tailnet', 'devservices1.example.com:3456'],
    ['a lookalike suffix', 'devservices1.ts.net.example.com:3456'],
    ['a bare address', '100.101.102.103:3456']
  ])('is never resolved for a server with %s', async (_label, server) => {
    tailscaleReports([PEER])

    await expect(resolve(server)).rejects.toThrow(
      'TeamClaude server is not a Tailscale coordinator name'
    )
  })

  it.each([
    ['Tailscale is stopped', [PEER], 'Stopped', 'Tailscale is not running on this host'],
    ['two peers claim the name', [PEER, { ...PEER, ID: 'nPeer2' }], 'Running', NOT_A_PEER],
    ['the peer is offline', [{ ...PEER, Online: false }], 'Running', NOT_A_PEER],
    ['the peer has no node ID', [{ ...PEER, ID: '' }], 'Running', NOT_A_PEER],
    [
      'the peer has no tailnet address',
      [{ ...PEER, TailscaleIPs: ['8.8.8.8', 'not-an-ip', 42] }],
      'Running',
      'TeamClaude coordinator has no tailnet address'
    ]
  ])('is refused when %s', async (_label, peers, backendState, message) => {
    tailscaleReports(peers, backendState)

    await expect(resolve(SERVER)).rejects.toThrow(message)
  })
})
