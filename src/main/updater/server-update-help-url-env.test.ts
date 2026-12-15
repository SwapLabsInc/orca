import { afterEach, describe, expect, it, vi } from 'vitest'
import { readRemoteServerUpdateSupport } from '../../shared/remote-runtime/host-catalog/remote-server-update-help-url'
import { readServerUpdateHelpUrlEnv } from './server-update-help-url-env'

const manual = {
  installMode: 'unsupported-headless-serve',
  automatic: false,
  reason: 'manual-service-update-required'
}

/** The link a client keeps from a host's status reply as it arrives: JSON, whatever the type says. */
function overTheWire(helpUrl: unknown): unknown {
  const support = readRemoteServerUpdateSupport(JSON.parse(JSON.stringify({ ...manual, helpUrl })))
  expect(support).toMatchObject(manual)
  return support && 'helpUrl' in support ? support.helpUrl : null
}

// The link is rendered as something to click, on the word of a host's environment and of a peer.
describe('a server update help link', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['an https URL', 'https://example.com/runbooks/orca-update?host=dev#converge', true],
    ['http', 'http://example.com/runbook', false],
    ['a script scheme', 'javascript:alert(1)', false],
    ['a file', 'file:///etc/passwd', false],
    ['a scheme-relative URL', '//example.com/runbook', false],
    ['a line break the URL parser would strip', 'https://example.com/\nrunbook', false]
  ])('is taken from the environment and from the wire alike: %s', (_label, value, safe) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const kept = safe ? value : null

    expect(readServerUpdateHelpUrlEnv({ ORCA_SERVER_UPDATE_HELP_URL: value })).toBe(kept)
    expect(overTheWire(value)).toBe(kept)
  })

  it('is dropped when a peer sends anything but a string', () => {
    expect(overTheWire({ href: 'https://example.com/runbook' })).toBeNull()
  })
})
