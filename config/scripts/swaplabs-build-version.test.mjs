import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compareAppVersions } from '../../src/shared/app-lifecycle/identity/app-version'
import {
  isSwapLabsVersion,
  swapLabsTagToVersion,
  swapLabsVersionToTag
} from '../../src/shared/updater/swaplabs-release'
import {
  SWAPLABS_PRERELEASE_IDENTIFIER,
  assertSwaplabsVersionAdvances,
  compareSwaplabsVersions,
  createSwaplabsBuildVersion,
  createSwaplabsReleaseTag,
  formatSwaplabsBuildStamp,
  formatSwaplabsReleaseName,
  getSwaplabsBuildIdentity,
  isSwaplabsBuildVersion,
  parseSwaplabsBaseVersion,
  requireSwaplabsDelta
} from './swaplabs-build-version.mjs'

const at = new Date('2026-09-24T15:30:00Z')
// What SwapLabsInc/SwapLabs's pin automation accepts as a fork release tag.
const PIN_TAG_PATTERN =
  /^swaplabs-v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?\+[0-9]{12}(\.[0-9A-Za-z]+)*$/

describe('createSwaplabsBuildVersion', () => {
  it('stamps the base with the fork identifier and a zero-padded UTC minute', () => {
    expect(createSwaplabsBuildVersion('1.4.197', new Date('2026-07-28T04:05:59Z'))).toBe(
      '1.4.197-swaplabs.202607280405'
    )
  })

  // A base with an rc tail continues that prerelease with a dot rather than
  // opening a second one.
  it('keeps an rc tail and continues its prerelease', () => {
    expect(createSwaplabsBuildVersion('1.4.198-rc.1', at)).toBe(
      '1.4.198-rc.1.swaplabs.202609241530'
    )
  })

  // Plan decision D1: the stamp precedes the delta so time wins over the label.
  it('appends a delta after the stamp', () => {
    expect(createSwaplabsBuildVersion('1.4.197', at, 'resume.1')).toBe(
      '1.4.197-swaplabs.202609241530.resume.1'
    )
    expect(createSwaplabsBuildVersion('1.4.198-rc.1', at, 'resume.1')).toBe(
      '1.4.198-rc.1.swaplabs.202609241530.resume.1'
    )
  })

  it('orders fork builds by stamp, whatever their deltas say', () => {
    const older = createSwaplabsBuildVersion('1.4.197', at, 'resume.2')
    const newer = createSwaplabsBuildVersion(
      '1.4.197',
      new Date('2026-09-24T15:31:00Z'),
      'resume.1'
    )
    expect(compareAppVersions(older, newer)).toBeLessThan(0)
    expect(
      compareAppVersions(
        createSwaplabsBuildVersion('1.4.197', at),
        createSwaplabsBuildVersion('1.4.197', at, 'resume.1')
      )
    ).toBeLessThan(0)
  })

  // A fork build of an RC ranks above that RC and below the stable, while a
  // stable-based fork build ranks below its stable. Cross-source comparisons are never made by semver; this
  // pins the ordering the updater's source registry is built to ignore.
  it('sits between its rc base and the stable, and below a stable base', () => {
    const rcBuild = createSwaplabsBuildVersion('1.4.198-rc.1', at)
    expect(compareAppVersions(rcBuild, '1.4.198-rc.1')).toBeGreaterThan(0)
    expect(compareAppVersions(rcBuild, '1.4.198')).toBeLessThan(0)
    expect(compareAppVersions(createSwaplabsBuildVersion('1.4.197', at), '1.4.197')).toBeLessThan(0)
  })

  it('rejects invalid input', () => {
    expect(() => createSwaplabsBuildVersion('nope', at)).toThrow(/valid semver/)
    expect(() => createSwaplabsBuildVersion('1.4.197', new Date('nope'))).toThrow(/invalid/)
    expect(() => createSwaplabsBuildVersion('1.4.197', at, 'resume..1')).toThrow(/empty/)
    expect(() => createSwaplabsBuildVersion('1.4.197', at, 'resume.01')).toThrow(/leading zero/)
    expect(() => createSwaplabsBuildVersion('1.4.197', at, 'resume 1')).toThrow(/alphanumerics/)
  })

  it('refuses a base that already carries the fork identifier', () => {
    expect(() => createSwaplabsBuildVersion('1.4.197-swaplabs.202609241530', at)).toThrow(
      /already carries/
    )
  })
})

describe('createSwaplabsReleaseTag', () => {
  // The stamp is always there: the app and the devvms pin read a tag without one as no release.
  it('uses the stamp when no delta names the build', () => {
    expect(createSwaplabsReleaseTag('1.4.197', { stamp: '202609241530' })).toBe(
      'swaplabs-v1.4.197+202609241530'
    )
    expect(createSwaplabsReleaseTag('1.4.198-rc.1', { stamp: '202609241530' })).toBe(
      'swaplabs-v1.4.198-rc.1+202609241530'
    )
  })

  it('appends a delta after the stamp, as the version does', () => {
    expect(createSwaplabsReleaseTag('1.4.204', { stamp: '202609241530', delta: 'resume.1' })).toBe(
      'swaplabs-v1.4.204+202609241530.resume.1'
    )
  })

  it('rejects a malformed stamp or delta', () => {
    expect(() => createSwaplabsReleaseTag('1.4.197', { stamp: '2026092415' })).toThrow(
      /YYYYMMDDHHMM/
    )
    expect(() => createSwaplabsReleaseTag('1.4.197', { delta: 'resume.1' })).toThrow(/YYYYMMDDHHMM/)
    expect(() =>
      createSwaplabsReleaseTag('1.4.197', { stamp: '202609241530', delta: '.' })
    ).toThrow(/empty/)
  })
})

describe('formatSwaplabsBuildStamp', () => {
  it('pads every field and reads the clock in UTC', () => {
    expect(formatSwaplabsBuildStamp(new Date('2026-01-05T03:07:00Z'))).toBe('202601050307')
  })
})

describe('formatSwaplabsReleaseName', () => {
  it('leads with the full app version, then the Pacific time and short sha', () => {
    expect(formatSwaplabsReleaseName('1.4.197-swaplabs.202609241530', 'abc1234def56', at)).toBe(
      '1.4.197-swaplabs.202609241530 • Sep 24, 8:30AM • abc1234'
    )
  })

  it('rejects a commit that is not a hex sha', () => {
    expect(() => formatSwaplabsReleaseName('1.4.197-swaplabs.202609241530', 'HEAD', at)).toThrow(
      /hex SHA/
    )
  })
})

describe('parseSwaplabsBaseVersion and requireSwaplabsDelta', () => {
  it('splits core and prerelease and validates the tail identifiers', () => {
    expect(parseSwaplabsBaseVersion('1.4.197')).toEqual({ core: '1.4.197', prerelease: null })
    expect(parseSwaplabsBaseVersion('1.4.198-rc.1')).toEqual({
      core: '1.4.198',
      prerelease: 'rc.1'
    })
    expect(() => parseSwaplabsBaseVersion('1.4.198-rc.01')).toThrow(/leading zero/)
  })

  it('mirrors the orca-fork-ops delta rules', () => {
    expect(() => requireSwaplabsDelta('')).toThrow(/empty/)
    expect(() => requireSwaplabsDelta('resume.')).toThrow(/empty dot-separated/)
    expect(() => requireSwaplabsDelta('résumé.1')).toThrow(/alphanumerics/)
    expect(() => requireSwaplabsDelta('resume.1')).not.toThrow()
    expect(() => requireSwaplabsDelta('fix-123')).not.toThrow()
  })
})

describe('getSwaplabsBuildIdentity', () => {
  const withPackageVersion = (version, run) => {
    const directory = mkdtempSync(join(tmpdir(), 'swaplabs-identity-'))
    const packageJsonPath = join(directory, 'package.json')
    writeFileSync(packageJsonPath, JSON.stringify({ version }))
    try {
      return run(packageJsonPath)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }

  // The tag, version and title are three spellings of one identity; a workflow
  // that consumed them separately must never see them disagree.
  it('emits one consistent identity from the release tags and HEAD', () => {
    withPackageVersion('1.4.214', (packageJsonPath) => {
      const identity = getSwaplabsBuildIdentity(at, {
        packageJsonPath,
        publishedVersions: ['v1.4.214', 'v1.4.247', 'v1.4.24-rc.0']
      })
      expect(identity.base).toBe('1.4.248')
      expect(identity.stamp).toBe('202609241530')
      expect(identity.version).toBe('1.4.248-swaplabs.202609241530')
      expect(identity.tag).toBe('swaplabs-v1.4.248+202609241530')
      expect(identity.commit).toMatch(/^[0-9a-f]{12}$/)
      expect(identity.name).toBe(
        `${identity.version} • Sep 24, 8:30AM • ${identity.commit.slice(0, 7)}`
      )
      expect(identity.version.split(/[-.]/)).toContain(SWAPLABS_PRERELEASE_IDENTIFIER)
    })
  })

  it('carries a delta into both the version and the tag', () => {
    withPackageVersion('1.4.204', (packageJsonPath) => {
      const identity = getSwaplabsBuildIdentity(at, { packageJsonPath, delta: 'resume.1' })
      expect(identity.version).toBe('1.4.204-swaplabs.202609241530.resume.1')
      expect(identity.tag).toBe('swaplabs-v1.4.204+202609241530.resume.1')
    })
  })

  // Why: the app finds a release by mapping its own version to this tag, and offers one by
  // mapping the tag back; the devvms pin takes only tags of this form.
  it.each([
    ['1.4.197', ''],
    ['1.4.198-rc.1', ''],
    ['1.4.197', 'resume.1'],
    ['1.4.198-rc.1', 'hotfix2']
  ])('emits a version and a tag the app maps to each other (%s, delta "%s")', (base, delta) => {
    const version = createSwaplabsBuildVersion(base, at, delta)
    const tag = createSwaplabsReleaseTag(base, { stamp: formatSwaplabsBuildStamp(at), delta })
    expect(swapLabsTagToVersion(tag)).toBe(version)
    expect(swapLabsVersionToTag(version)).toBe(tag)
    expect(tag).toMatch(PIN_TAG_PATTERN)
  })
})

// Why: fork builds are read as ordered by stamp but installed by semver; the pipeline refuses a
// build where the two disagree, so the updater never has to choose between them.
describe('swaplabs fork build monotonic versions', () => {
  it('orders versions by semver precedence', () => {
    expect(
      compareSwaplabsVersions('1.4.198-swaplabs.202609251500', '1.4.197-swaplabs.202609251600')
    ).toBe(1)
    expect(
      compareSwaplabsVersions('1.4.198-rc.1.swaplabs.202609251500', '1.4.198-swaplabs.202609241500')
    ).toBe(-1)
    expect(
      compareSwaplabsVersions('1.4.198-swaplabs.202609251500', '1.4.198-swaplabs.202609251500')
    ).toBe(0)
    expect(
      compareSwaplabsVersions(
        '1.4.198-swaplabs.202609251500.resume',
        '1.4.198-swaplabs.202609251500'
      )
    ).toBe(1)
  })

  it('accepts a build that rises, and the first build with no predecessor', () => {
    expect(() =>
      assertSwaplabsVersionAdvances(
        '1.4.198-swaplabs.202609251500',
        '1.4.198-swaplabs.202609241500'
      )
    ).not.toThrow()
    expect(() => assertSwaplabsVersionAdvances('1.4.198-swaplabs.202609251500', '')).not.toThrow()
  })

  it('refuses a newer stamp cut from a lower base', () => {
    expect(() =>
      assertSwaplabsVersionAdvances(
        '1.4.197-swaplabs.202609251500',
        '1.4.198-swaplabs.202609241500'
      )
    ).toThrow(/does not sort above/)
  })
})

describe('isSwaplabsBuildVersion', () => {
  it('accepts exactly what createSwaplabsBuildVersion emits', () => {
    for (const [base, delta] of [
      ['1.4.197', ''],
      ['1.4.198-rc.1', ''],
      ['1.4.197', 'resume.1'],
      ['1.4.198-rc.1', 'hotfix-2']
    ]) {
      expect(isSwaplabsBuildVersion(createSwaplabsBuildVersion(base, at, delta))).toBe(true)
    }
  })

  // Why: this one check gates packaging and the manifest, so anything the
  // updater's semver parser would refuse must be refused here first, and so must a
  // version the app would not take for a fork build: it would update from upstream.
  it.each([
    ['a bare package version', '1.4.197'],
    ['the fork identifier after another prerelease', '1.4.197-beta.1.swaplabs.202609241530'],
    ['the fork identifier after a bare rc', '1.4.197-rc.swaplabs.202609241530'],
    ['the fork identifier in the delta', '1.4.197-resume.swaplabs.202609241530'],
    ['a stamp without the fork identifier', '1.4.197-202609241530'],
    ['a short stamp', '1.4.197-swaplabs.20260924'],
    ['build metadata in the tail', '1.4.197-swaplabs.202609241530.resume.1+extra'],
    ['a space in the tail', '1.4.197-swaplabs.202609241530.foo bar'],
    ['an empty identifier in the tail', '1.4.197-swaplabs.202609241530.resume..1'],
    ['a trailing dot', '1.4.197-swaplabs.202609241530.'],
    ['a leading zero in the tail', '1.4.197-swaplabs.202609241530.resume.01'],
    ['a non-string', undefined]
  ])('refuses %s', (_name, version) => {
    expect(isSwaplabsBuildVersion(version)).toBe(false)
  })

  // The app's rule lives in src/shared/updater/swaplabs-release.ts, which a plain node script
  // cannot import; this pins the two together.
  it.each([
    '1.4.197-swaplabs.202609241530',
    '1.4.198-rc.1.swaplabs.202609241530',
    '1.4.197-swaplabs.202609241530.resume.1',
    '1.4.197',
    '1.4.197-rc.1',
    '1.4.197-beta.1.swaplabs.202609241530',
    '1.4.197-rc.swaplabs.202609241530',
    '1.4.197-swaplabs.resume.1',
    '1.4.197-swaplabs.20260924',
    '1.4.197-hourly.202609241530'
  ])('agrees with the app on whether %s is a fork build with a release', (version) => {
    expect(isSwaplabsBuildVersion(version)).toBe(swapLabsVersionToTag(version) !== null)
    if (isSwaplabsBuildVersion(version)) {
      expect(isSwapLabsVersion(version)).toBe(true)
    }
  })
})
