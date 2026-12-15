import { describe, expect, it } from 'vitest'
import { compareAppVersions } from '../../src/shared/app-lifecycle/identity/app-version'
import {
  isSwapLabsVersion,
  swapLabsTagToVersion,
  swapLabsVersionToTag
} from '../../src/shared/updater/swaplabs-release'
import {
  assertSwaplabsVersionAdvances,
  createSwaplabsBuildVersion,
  createSwaplabsReleaseTag,
  formatSwaplabsBuildStamp,
  isSwaplabsBuildVersion
} from './swaplabs-build-version.mjs'

// LOCAL: the pipeline spells one build identity twice, as an app version and as a release tag.
// The app maps one to the other and the host pin matches the tag, so the three must agree.

const at = new Date('2026-09-24T15:30:00Z')
// What SwapLabsInc/SwapLabs's pin automation accepts as a fork release tag.
const PIN_TAG_PATTERN =
  /^swaplabs-v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?\+[0-9]{12}(\.[0-9A-Za-z]+)*$/

describe('a SwapLabs build identity', () => {
  it.each([
    ['1.4.197', '', '1.4.197-swaplabs.202609241530', 'swaplabs-v1.4.197+202609241530'],
    [
      '1.4.198-rc.1',
      'resume.1',
      '1.4.198-rc.1.swaplabs.202609241530.resume.1',
      'swaplabs-v1.4.198-rc.1+202609241530.resume.1'
    ]
  ])(
    'is a version and a tag the app maps to each other (%s, delta "%s")',
    (base, delta, version, tag) => {
      expect(createSwaplabsBuildVersion(base, at, delta)).toBe(version)
      expect(createSwaplabsReleaseTag(base, { stamp: formatSwaplabsBuildStamp(at), delta })).toBe(
        tag
      )
      expect(swapLabsTagToVersion(tag)).toBe(version)
      expect(swapLabsVersionToTag(version)).toBe(tag)
      expect(tag).toMatch(PIN_TAG_PATTERN)
    }
  )

  it.each([
    ['a delta with a dash, which the host pin does not match', '1.4.197', 'hot-fix'],
    ['a delta semver refuses', '1.4.197', 'resume.01'],
    ['a base that is already a fork build', '1.4.197-swaplabs.202609241530', '']
  ])('is not stamped from %s', (_label, base, delta) => {
    expect(() => createSwaplabsBuildVersion(base, at, delta)).toThrow()
  })

  // Why: fork builds are read as ordered by stamp but installed by semver, so a later build that
  // sorts lower would never be offered.
  it('orders by its stamp whatever its delta says, and is refused when it would not sort above the last release', () => {
    const earlier = createSwaplabsBuildVersion('1.4.197', at, 'resume.2')
    const later = createSwaplabsBuildVersion(
      '1.4.197',
      new Date('2026-09-24T15:31:00Z'),
      'resume.1'
    )
    expect(compareAppVersions(earlier, later)).toBe(-1)
    expect(() => assertSwaplabsVersionAdvances(later, earlier)).not.toThrow()
    expect(() => assertSwaplabsVersionAdvances(later, '')).not.toThrow()

    expect(() => assertSwaplabsVersionAdvances(earlier, later)).toThrow('does not sort above')
    expect(() =>
      assertSwaplabsVersionAdvances(
        '1.4.197-swaplabs.202609251500',
        '1.4.198-swaplabs.202609241500'
      )
    ).toThrow('does not sort above')
  })

  // Why here: a plain node script cannot import the app's rule, and this check gates packaging. A
  // version the two read differently ships as a build that updates from upstream.
  it.each([
    ['1.4.197-swaplabs.202609241530', true],
    ['1.4.198-rc.1.swaplabs.202609241530', true],
    ['1.4.197-swaplabs.202609241530.resume.1', true],
    ['1.4.197', false],
    ['1.4.197-rc.1', false],
    ['1.4.197-beta.1.swaplabs.202609241530', false],
    ['1.4.197-rc.swaplabs.202609241530', false],
    ['1.4.197-swaplabs.resume.1', false],
    ['1.4.197-swaplabs.20260924', false],
    ['1.4.197-hourly.202609241530', false]
  ])('reads %s as a fork release exactly when the app does', (version, isRelease) => {
    expect(isSwaplabsBuildVersion(version)).toBe(isRelease)
    expect(swapLabsVersionToTag(version) !== null).toBe(isRelease)
    expect(isRelease && !isSwapLabsVersion(version)).toBe(false)
  })
})
