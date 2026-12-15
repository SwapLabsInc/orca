import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { getGenericUpdateFeedOptions } from './updater-generic-feed-options'

const FORK_RELEASE =
  'https://github.com/SwapLabsInc/orca/releases/download/swaplabs-v1.4.312%2B202612151551'
const INERT = 'https://github.com/SwapLabsInc/orca/releases/download/not-a-swaplabs-release'
// What upstream's setup hands every updater until the first check pins a release.
const UPSTREAM_PLACEHOLDER = 'https://github.com/stablyai/orca/releases/latest/download'
const OUTSIDE_THE_FORK = [
  'https://github.com/stablyai/orca/releases/download/v1.4.311',
  'https://github.com/stablyai/orca-hourly/releases/download/v1.4.400-hourly.202612151400',
  'https://github.com/stablyai/orca/releases/download/swaplabs-v1.4.312%2B202612151551',
  'https://github.com/SwapLabsInc/orca/releases/download/v1.4.311',
  'https://github.com/SwapLabsInc/orca/releases/latest/download',
  'https://github.com/SwapLabsInc/orca-hourly/releases/download/swaplabs-v1.4.312%2B202612151551',
  'https://github.com/SwapLabsInc/orca/releases/download/../../../../stablyai/orca/releases/download/v1.4.311',
  'https://github.com/SwapLabsInc/orca/releases/download/swaplabs-v1.4.312%2B202612151551/../v1.4.311',
  'https://github.com.example.com/SwapLabsInc/orca/releases/download/swaplabs-v1.4.312%2B202612151551',
  'https://example.com/?https://github.com/SwapLabsInc/orca/releases/download/swaplabs-v1.4.312%2B202612151551',
  'http://127.0.0.1.example.com/latest',
  'not a url'
]

const feedUrl = (url: string): string =>
  getGenericUpdateFeedOptions(url, { platform: 'linux', arch: 'x64' }).url

describe('the feed URL an updater is given', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is only ever a fork release or a local build on a SwapLabs build', () => {
    installFakeAppEnvironment({ getVersion: () => '1.4.296-swaplabs.202612071126' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    for (const url of OUTSIDE_THE_FORK) {
      expect(feedUrl(url)).toBe(INERT)
      expect(feedUrl(url)).toBe(INERT)
    }
    expect(feedUrl(FORK_RELEASE)).toBe(FORK_RELEASE)
    expect(feedUrl('http://127.0.0.1:49152/orca-local-build')).toBe(
      'http://127.0.0.1:49152/orca-local-build'
    )
    // Each replaced URL is logged once, however often it is asked for.
    expect(warn.mock.calls.map(([message]) => message)).toEqual(
      OUTSIDE_THE_FORK.map((url) => expect.stringContaining(url))
    )
    // The placeholder is asked for on every launch: replaced like any other, with nothing to report.
    expect(feedUrl(UPSTREAM_PLACEHOLDER)).toBe(INERT)
    expect(warn).toHaveBeenCalledTimes(OUTSIDE_THE_FORK.length)
  })

  it('is whatever upstream asked for on any other build', () => {
    installFakeAppEnvironment({ getVersion: () => '1.4.311' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    for (const url of [...OUTSIDE_THE_FORK, UPSTREAM_PLACEHOLDER, FORK_RELEASE]) {
      expect(feedUrl(url)).toBe(url)
    }
    expect(warn).not.toHaveBeenCalled()
  })
})
