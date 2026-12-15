import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { formatReleaseTitleTimestamp } from './release/versioning/release-title-timestamp.mjs'
import {
  readPublishedVersionsFromEnv,
  resolveDevChannelBaseVersion
} from './release/versioning/dev-channel-base-version.mjs'

// LOCAL: SwapLabs fork build identity. Emits the two forms of one identity that
// `orca-fork-ops build-version` also produces — the app version the packaged app
// reports and the git tag the release is published under — plus a minute stamp
// so fork builds order by time. Its unit test pins both strings so the CI script
// and the skill cannot drift apart silently.

/** Prerelease identifier every SwapLabs build carries; the app is a fork build by it. */
export const SWAPLABS_PRERELEASE_IDENTIFIER = 'swaplabs'
/** `swaplabs-v1.4.197+202609241530` — the orca-fork-ops tag form; `+` stays on the tag only. */
export const SWAPLABS_TAG_PREFIX = 'swaplabs-v'

const SEMVER = /^(\d+\.\d+\.\d+)(?:-([0-9A-Za-z.-]+))?$/
const PRERELEASE_IDENTIFIER = /^[0-9A-Za-z-]+$/
const BUILD_STAMP = /^\d{12}$/

/**
 * Every dot-separated part must be a legal semver prerelease identifier: non-empty,
 * `[0-9A-Za-z-]`, and free of a leading zero when numeric. A charset regex cannot
 * express the last rule, and the packaging step rejects the version long after a
 * looser check would have said yes.
 */
function findPrereleaseIdentifierProblem(value, what) {
  for (const identifier of value.split('.')) {
    if (!identifier) {
      return `${what} has an empty dot-separated part (e.g. resume.1): ${JSON.stringify(value)}`
    }
    if (!PRERELEASE_IDENTIFIER.test(identifier)) {
      return `${what} parts must be alphanumerics and dashes, separated by dots (e.g. resume.1): ${JSON.stringify(value)}`
    }
    if (/^0\d/.test(identifier)) {
      return `${what} part ${JSON.stringify(identifier)} is numeric with a leading zero, which semver forbids in a prerelease: ${JSON.stringify(value)}`
    }
  }
  return null
}

function requirePrereleaseIdentifiers(value, what) {
  const problem = findPrereleaseIdentifierProblem(value, what)
  if (problem !== null) {
    throw new Error(problem)
  }
}

/** Reject a delta that would make the app version invalid semver. Mirrors orca-fork-ops. */
export function requireSwaplabsDelta(delta) {
  if (typeof delta !== 'string' || !delta) {
    throw new Error('delta is empty; pass something like resume.1')
  }
  requirePrereleaseIdentifiers(delta, 'delta')
}

/**
 * The upstream base the build sits on. `getSwaplabsBuildIdentity` resolves one
 * without a prerelease tail; a base passed in with an `-rc.N` tail has to satisfy
 * the same identifier rules as the delta appended after it.
 */
export function parseSwaplabsBaseVersion(baseVersion) {
  const match = SEMVER.exec(String(baseVersion ?? ''))
  if (!match) {
    throw new Error(`Package version is not valid semver: ${baseVersion}`)
  }
  const [, core, prerelease] = match
  if (prerelease !== undefined) {
    requirePrereleaseIdentifiers(prerelease, 'package version prerelease')
    // Why: a package.json that already carries the fork identifier would stamp it
    // twice, and the updater classifies the build by the first occurrence.
    if (prerelease.split('.').includes(SWAPLABS_PRERELEASE_IDENTIFIER)) {
      throw new Error(
        `Package version already carries the ${SWAPLABS_PRERELEASE_IDENTIFIER} identifier: ${baseVersion}`
      )
    }
  }
  return { core, prerelease: prerelease ?? null }
}

/** `202609241530` — UTC to the minute, the same stamp hourly builds use as their sort key. */
export function formatSwaplabsBuildStamp(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new Error('SwapLabs build timestamp is invalid.')
  }
  const pad = (value, width = 2) => String(value).padStart(width, '0')
  return [
    pad(date.getUTCFullYear(), 4),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes())
  ].join('')
}

/**
 * `1.4.197-swaplabs.202609241530[.resume.1]`, or `1.4.198-rc.1.swaplabs.202609241530[.resume.1]`
 * when the base is an RC.
 *
 * Why the stamp comes before the delta: prerelease identifiers compare left to
 * right, so a delta first would order `resume.2` above a newer `resume.1`. Why a
 * prerelease suffix and not `+` build metadata: metadata is ignored in precedence
 * and several packaging targets reject `+` in a package version.
 */
export function createSwaplabsBuildVersion(baseVersion, date, delta = '') {
  const base = parseSwaplabsBaseVersion(baseVersion)
  const stamp = formatSwaplabsBuildStamp(date)
  if (delta) {
    requireSwaplabsDelta(delta)
  }
  const identifiers = [SWAPLABS_PRERELEASE_IDENTIFIER, stamp, delta].filter(Boolean).join('.')
  return base.prerelease ? `${baseVersion}.${identifiers}` : `${baseVersion}-${identifiers}`
}

/**
 * `swaplabs-v1.4.197+202609241530`, or `swaplabs-v1.4.197+202609241530.resume.1` when a
 * delta names the build. Why always the stamp: the app maps this tag to the build's
 * version and back (`src/shared/updater/swaplabs-release.ts`) and the devvms pin matches
 * the same form, so a tag without it is a release nothing offers.
 */
export function createSwaplabsReleaseTag(baseVersion, { stamp, delta = '' }) {
  parseSwaplabsBaseVersion(baseVersion)
  if (!BUILD_STAMP.test(String(stamp ?? ''))) {
    throw new Error(`SwapLabs build stamp must be YYYYMMDDHHMM: ${stamp}`)
  }
  if (delta) {
    requireSwaplabsDelta(delta)
  }
  return `${SWAPLABS_TAG_PREFIX}${baseVersion}+${stamp}${delta ? `.${delta}` : ''}`
}

/**
 * `1.4.197-swaplabs.202609241530 • Sep 24, 8:30AM • abc1234` — the release title.
 * The full app version leads because older fork builds read a release's version
 * from its title; newer ones map it from the tag.
 */
export function formatSwaplabsReleaseName(version, commit, date) {
  if (!/^[0-9a-f]{7,40}$/.test(String(commit ?? ''))) {
    throw new Error(`Commit must be a hex SHA of at least 7 characters: ${commit}`)
  }
  return [version, formatReleaseTitleTimestamp(date), commit.slice(0, 7)].join(' • ')
}

function compareIdentifiers(left, right) {
  const leftNumeric = /^\d+$/.test(left)
  const rightNumeric = /^\d+$/.test(right)
  if (leftNumeric && rightNumeric) {
    return Math.sign(Number(left) - Number(right))
  }
  if (leftNumeric !== rightNumeric) {
    return leftNumeric ? -1 : 1
  }
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Whether a version is one `createSwaplabsBuildVersion` could have emitted and the app
 * takes for a fork build: semver whose prerelease is the fork identifier and a minute
 * stamp, directly after the base or its `rc.N`, with every identifier legal. Why the
 * position: the app looks nowhere else, and a build it does not recognise updates from
 * upstream. Why the whole string is parsed: this gates packaging and
 * the manifest, so a tail electron-updater's semver parser would refuse (`foo bar`,
 * `resume.1+extra`, `resume..1`, a leading zero) has to fail here, not at install time.
 */
export function isSwaplabsBuildVersion(version) {
  const prerelease = SEMVER.exec(String(version ?? ''))?.[2]
  if (!prerelease || findPrereleaseIdentifierProblem(prerelease, 'version') !== null) {
    return false
  }
  const identifiers = prerelease.split('.')
  const marker = identifiers[0] === 'rc' && /^\d+$/.test(identifiers[1] ?? '') ? 2 : 0
  return (
    identifiers[marker] === SWAPLABS_PRERELEASE_IDENTIFIER &&
    BUILD_STAMP.test(identifiers[marker + 1] ?? '')
  )
}

/** SemVer 2.0 precedence, the order electron-updater installs by. */
export function compareSwaplabsVersions(left, right) {
  const [a, b] = [left, right].map((version) => {
    const match = SEMVER.exec(String(version ?? '').trim())
    if (!match) {
      throw new Error(`Not a semver version: ${version}`)
    }
    return { core: match[1].split('.'), pre: match[2] ? match[2].split('.') : [] }
  })
  for (let index = 0; index < 3; index++) {
    const order = compareIdentifiers(a.core[index], b.core[index])
    if (order !== 0) {
      return order
    }
  }
  if (a.pre.length === 0 || b.pre.length === 0) {
    return Math.sign(b.pre.length - a.pre.length)
  }
  for (let index = 0; index < Math.min(a.pre.length, b.pre.length); index++) {
    const order = compareIdentifiers(a.pre[index], b.pre[index])
    if (order !== 0) {
      return order
    }
  }
  return Math.sign(a.pre.length - b.pre.length)
}

/**
 * Why: the updater installs by semver while fork builds read as ordered by stamp; refusing a
 * build that does not also rise in semver keeps the two orders identical for every release.
 */
export function assertSwaplabsVersionAdvances(next, previous) {
  if (previous && compareSwaplabsVersions(next, previous) <= 0) {
    throw new Error(
      `Fork build ${next} does not sort above the last published fork build ${previous}; the in-app updater would never offer it.`
    )
  }
}

export function getSwaplabsBuildIdentity(
  now = new Date(),
  { delta = '', packageJsonPath = resolve('package.json'), publishedVersions = [] } = {}
) {
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
  const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
    encoding: 'utf8'
  }).trim()
  // Why the tags: upstream bumps the version on each release's tag, so main's package.json stays behind what it shipped.
  const base = resolveDevChannelBaseVersion(packageJson.version, publishedVersions)
  const stamp = formatSwaplabsBuildStamp(now)
  const version = createSwaplabsBuildVersion(base, now, delta)
  return {
    base,
    stamp,
    delta,
    commit,
    version,
    tag: createSwaplabsReleaseTag(base, { stamp, delta }),
    name: formatSwaplabsReleaseName(version, commit, now)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const publishedVersions = readPublishedVersionsFromEnv()
  // Why refuse: without a release tag the base silently falls back to the stale package.json version.
  if (!publishedVersions.some((tag) => SEMVER.test(tag.replace(/^v/, '')))) {
    throw new Error(
      'ORCA_PUBLISHED_VERSIONS names no release version; pass the release tags (v1.4.247 ...) the base is resolved from.'
    )
  }
  const identity = getSwaplabsBuildIdentity(new Date(), {
    delta: (process.env.ORCA_SWAPLABS_DELTA ?? '').trim(),
    publishedVersions
  })
  assertSwaplabsVersionAdvances(
    identity.version,
    (process.env.SWAPLABS_PREVIOUS_VERSION ?? '').trim()
  )
  // Consumed by the workflow via $GITHUB_OUTPUT; `name` last because it is the
  // one value that contains spaces.
  process.stdout.write(
    `version=${identity.version}\ntag=${identity.tag}\ncommit=${identity.commit}\nbase=${identity.base}\nstamp=${identity.stamp}\nname=${identity.name}\n`
  )
}
