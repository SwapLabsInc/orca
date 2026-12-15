import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'

const { mainHttpFetchMock } = vi.hoisted(() => ({ mainHttpFetchMock: vi.fn() }))

vi.mock('electron', () => ({ app: { isPackaged: true }, net: { request: vi.fn() } }))
vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({ fetch: mainHttpFetchMock, proxySession: () => null })
}))

const RELEASES = 'https://github.com/SwapLabsInc/orca/releases'

describe('a SwapLabs build whose newest release has no build for this machine yet', () => {
  beforeEach(() => {
    vi.resetModules()
    installFakeAppEnvironment({ getVersion: () => '1.4.296-swaplabs.202612071126' })
    // The release is listed, and its manifest for this platform is not attached.
    mainHttpFetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url === `${RELEASES}.atom`
          ? new Response(
              `<feed><entry><link href="${RELEASES}/tag/swaplabs-v1.4.312%2B202612151739"/></entry></feed>`
            )
          : new Response('', { status: 404 })
      )
    )
  })

  // Why: fork versions are prereleases, and upstream answers a prerelease check that finds
  // nothing ready with "couldn't reach the update server".
  it('is told the release is not ready, not that the update server is unreachable', async () => {
    const { resolveDefaultReleaseFeed } = await import('./resolve-default-release-feed')
    const { UpdaterCheckFailure } = await import('../lifecycle/updater-check-failure')

    const failure = await resolveDefaultReleaseFeed({
      currentVersion: '1.4.296-swaplabs.202612071126',
      team: undefined,
      includePrerelease: false,
      memberChannel: null,
      ignoreDelay: false,
      getUpdateDelayDays: null
    }).catch((error: unknown) => error)

    expect(failure).toMatchObject({ reason: 'release-not-ready', releaseChannel: 'default' })
    // The predicate the check-failure handler picks `releaseNotReady` by.
    expect(
      Reflect.get(UpdaterCheckFailure.prototype, 'isStableReleaseNotReadyFailure')(failure)
    ).toBe(true)
  })
})
