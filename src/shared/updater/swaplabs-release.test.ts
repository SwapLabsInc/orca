import { beforeEach, describe, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import {
  isSwapLabsVersion,
  listedReleaseTag,
  readFeedEntryTag,
  releaseDownloadUrl,
  swapLabsDownloadUrlVersion,
  swapLabsTagToVersion,
  swapLabsVersionToTag
} from './swaplabs-release'

const UPSTREAM_HREF = /href="https:\/\/github\.com\/stablyai\/orca\/releases\/tag\/([^"]+)"/
const DOWNLOAD_BASE = 'https://github.com/SwapLabsInc/orca/releases/download'

const feedEntry = (repo: string, encodedTag: string): string =>
  `<id>tag:github.com,2008:Repository/1/x</id><link rel="alternate" type="text/html" href="https://github.com/${repo}/releases/tag/${encodedTag}"/>`

describe('SwapLabs release tags and versions', () => {
  it.each([
    ['swaplabs-v1.4.312+202612151551', '1.4.312-swaplabs.202612151551'],
    ['swaplabs-v1.4.198-rc.1+202609241530', '1.4.198-rc.1.swaplabs.202609241530'],
    ['swaplabs-v1.4.197+202609241530.resume.1', '1.4.197-swaplabs.202609241530.resume.1'],
    ['swaplabs-v1.4.198-rc.12+202609241530.a-b.2', '1.4.198-rc.12.swaplabs.202609241530.a-b.2']
  ])('maps %s to %s and back', (tag, version) => {
    expect(swapLabsTagToVersion(tag)).toBe(version)
    expect(swapLabsVersionToTag(version)).toBe(tag)
    expect(swapLabsVersionToTag(`v${version}`)).toBe(tag)
    expect(isSwapLabsVersion(version)).toBe(true)
  })

  it.each([
    ['a mirrored upstream tag', 'v1.4.311'],
    ['a tag with no stamp', 'swaplabs-v1.4.197+resume.1'],
    ['a short stamp', 'swaplabs-v1.4.197+2026092415'],
    ['a still-encoded tag', 'swaplabs-v1.4.312%2B202612151551'],
    ['a tag with a path', 'swaplabs-v1.4.312+202612151551/../v1.4.311'],
    ['a prefixed tag', 'xswaplabs-v1.4.312+202612151551']
  ])('reads %s as no fork release', (_label, tag) => {
    expect(swapLabsTagToVersion(tag)).toBeNull()
  })

  it.each([['1.4.311'], ['1.4.311-rc.2'], ['1.4.311-hourly.202612151400'], ['not a version']])(
    'gives %s no fork tag',
    (version) => {
      expect(swapLabsVersionToTag(version)).toBeNull()
      expect(isSwapLabsVersion(version)).toBe(false)
    }
  )

  // Why: a fork version the tag form cannot spell must still never follow upstream.
  it('counts an unstamped fork version as a fork build, with no release of its own', () => {
    expect(isSwapLabsVersion('1.4.197-swaplabs.resume.1')).toBe(true)
    expect(swapLabsVersionToTag('1.4.197-swaplabs.resume.1')).toBeNull()
  })
})

describe('on a SwapLabs build', () => {
  beforeEach(() => {
    installFakeAppEnvironment({ getVersion: () => '1.4.296-swaplabs.202612071126' })
  })

  it('reads a fork release from its feed entry, whose href carries + as %2B', () => {
    expect(
      readFeedEntryTag(
        feedEntry('SwapLabsInc/orca', 'swaplabs-v1.4.312%2B202612151551'),
        UPSTREAM_HREF
      )
    ).toBe('v1.4.312-swaplabs.202612151551')
  })

  it.each([
    ['a mirrored upstream tag', feedEntry('SwapLabsInc/orca', 'v1.4.311')],
    ["an entry of upstream's own feed", feedEntry('stablyai/orca', 'v1.4.311')],
    [
      'a fork tag in another repository',
      feedEntry('stablyai/orca', 'swaplabs-v1.4.312%2B202612151551')
    ],
    ['a tag with no stamp', feedEntry('SwapLabsInc/orca', 'swaplabs-v1.4.197%2Bresume.1')],
    ['a broken escape', feedEntry('SwapLabsInc/orca', 'swaplabs-v1.4.312%2')]
  ])('never selects %s', (_label, entry) => {
    expect(readFeedEntryTag(entry, UPSTREAM_HREF)).toBeUndefined()
  })

  it('lists only fork releases from the REST release list', () => {
    expect(listedReleaseTag('swaplabs-v1.4.312+202612151551')).toBe(
      'v1.4.312-swaplabs.202612151551'
    )
    expect(listedReleaseTag('v1.4.311')).toBe('')
  })

  it('builds a download URL only for a fork release, whatever base upstream names', () => {
    const upstreamBase = 'https://github.com/stablyai/orca-hourly/releases/download'
    const url = releaseDownloadUrl(upstreamBase, 'v1.4.312-swaplabs.202612151551')
    expect(url).toBe(`${DOWNLOAD_BASE}/swaplabs-v1.4.312%2B202612151551`)
    expect(swapLabsDownloadUrlVersion(url)).toBe('1.4.312-swaplabs.202612151551')
    for (const tag of [
      'v1.4.311',
      'v1.4.400-hourly.202612151400',
      'swaplabs-v1.4.312+202612151551'
    ]) {
      expect(() => releaseDownloadUrl(upstreamBase, tag)).toThrow('is not a SwapLabs release')
    }
  })
})

describe('on any other build', () => {
  it('leaves upstream feed entries, release tags and download URLs as they are', () => {
    expect(readFeedEntryTag(feedEntry('stablyai/orca', 'v1.4.311'), UPSTREAM_HREF)).toBe('v1.4.311')
    expect(listedReleaseTag('v1.4.311')).toBe('v1.4.311')
    expect(
      releaseDownloadUrl('https://github.com/stablyai/orca/releases/download', 'v1.4.311')
    ).toBe('https://github.com/stablyai/orca/releases/download/v1.4.311')
  })
})
