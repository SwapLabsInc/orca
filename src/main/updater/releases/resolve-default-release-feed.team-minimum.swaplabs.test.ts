import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'

const { mainHttpFetchMock } = vi.hoisted(() => ({ mainHttpFetchMock: vi.fn() }))

vi.mock('electron', () => ({
  app: { isPackaged: true },
  net: {
    // Every asset a manifest names answers, so only the minimum decides what is offered.
    request: () => {
      const request = Object.assign(new EventEmitter(), {
        abort: () => {},
        end: () => queueMicrotask(() => request.emit('response', { statusCode: 200 }))
      })
      return request
    }
  }
}))
vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({ fetch: mainHttpFetchMock, proxySession: () => null })
}))
// Why mocked: the real one runs the host's `gh` for a token.
vi.mock('./updater-release-api-token', () => ({
  resolveReleaseApiToken: async () => null,
  rejectReleaseApiToken: () => {}
}))

const RELEASES = 'https://github.com/SwapLabsInc/orca/releases'
const CURRENT = '1.4.296-swaplabs.202612071126'
const BELOW = { tag: 'swaplabs-v1.4.312+202612151739', version: '1.4.312-swaplabs.202612151739' }
const ABOVE = { tag: 'swaplabs-v1.4.321+202612201100', version: '1.4.321-swaplabs.202612201100' }
const TEAM = { orgIds: ['org_1'], minimumVersion: '1.4.320' }
const ORIGINAL = { platform: process.platform, arch: process.arch }

function publish(releases: (typeof BELOW)[]): void {
  mainHttpFetchMock.mockImplementation((url: string) => {
    if (url === `${RELEASES}.atom`) {
      const entries = releases.map(
        ({ tag }) => `<entry><link href="${RELEASES}/tag/${encodeURIComponent(tag)}"/></entry>`
      )
      return Promise.resolve(new Response(`<feed>${entries.join('')}</feed>`))
    }
    if (url.startsWith('https://api.github.com/repos/SwapLabsInc/orca/releases?')) {
      return Promise.resolve(
        Response.json(
          releases.map(({ tag }) => ({ tag_name: tag, assets: [{ name: 'latest-linux.yml' }] }))
        )
      )
    }
    const release = releases.find(
      ({ tag }) => url === `${RELEASES}/download/${encodeURIComponent(tag)}/latest-linux.yml`
    )
    return Promise.resolve(
      release
        ? new Response(`version: ${release.version}\npath: orca-linux.AppImage\n`)
        : new Response('', { status: 404 })
    )
  })
}

async function lookUp(): Promise<unknown> {
  const { resolveDefaultReleaseFeed } = await import('./resolve-default-release-feed')
  return resolveDefaultReleaseFeed({
    currentVersion: CURRENT,
    team: TEAM,
    includePrerelease: false,
    memberChannel: null,
    ignoreDelay: false,
    getUpdateDelayDays: null
  })
}

describe("a SwapLabs build under a team's minimum version, with no update delay", () => {
  beforeEach(() => {
    vi.resetModules()
    installFakeAppEnvironment({ getVersion: () => CURRENT })
    Object.defineProperty(process, 'platform', { value: 'linux' })
    Object.defineProperty(process, 'arch', { value: 'x64' })
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: ORIGINAL.platform })
    Object.defineProperty(process, 'arch', { value: ORIGINAL.arch })
  })

  it('is offered a release at or above the minimum and never a newer one below it', async () => {
    publish([BELOW])
    await expect(lookUp()).resolves.toEqual({ kind: 'not-available', delayedUpdate: null })

    vi.resetModules()
    publish([ABOVE, BELOW])
    await expect(lookUp()).resolves.toMatchObject({
      kind: 'ready',
      url: `${RELEASES}/download/swaplabs-v1.4.321%2B202612201100`,
      tags: ['v1.4.321-swaplabs.202612201100']
    })
  })
})
