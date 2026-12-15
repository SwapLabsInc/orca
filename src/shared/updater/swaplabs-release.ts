import { getAppEnvironment } from '../app-lifecycle/app-environment'
import {
  FetchResponseBodyTooLargeError,
  readFetchResponseTextWithinLimit
} from '../network/fetch-response-body'
import { MAC_SELF_UPDATE_MAX_MANIFEST_BYTES } from './mac-self-update-assets'

/**
 * LOCAL: the one release source a SwapLabs fork build updates from. Upstream's updater keeps its
 * own tag form, `v<version>`; the fork's real tags exist only where a release is read or a URL built.
 */

const REPO = 'SwapLabsInc/orca'
const RELEASES_URL = `https://github.com/${REPO}/releases`
const DOWNLOAD_BASE = `${RELEASES_URL}/download`
/** Names no release, so an updater handed it finds nothing. */
const INERT_FEED_URL = `${DOWNLOAD_BASE}/not-a-swaplabs-release`
/** What upstream's setup hands electron-updater until the first check pins a release. */
const UPSTREAM_PLACEHOLDER_FEED_URL = 'https://github.com/stablyai/orca/releases/latest/download'
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

// Why looser than the tag form: a malformed fork version must still never follow upstream.
const FORK_VERSION = /^v?\d+\.\d+\.\d+-(?:rc\.\d+\.)?swaplabs(?:\.|$)/i
const STAMPED_VERSION =
  /^v?(\d+\.\d+\.\d+)-(?:(rc\.\d+)\.)?swaplabs\.(\d{12}(?:\.[0-9A-Za-z-]+)*)$/i
const FORK_TAG = /^swaplabs-v(\d+\.\d+\.\d+)(?:-(rc\.\d+))?\+(\d{12}(?:\.[0-9A-Za-z-]+)*)$/
const FEED_TAG_HREF = /href="https:\/\/github\.com\/SwapLabsInc\/orca\/releases\/tag\/([^"/]+)"/

export function isSwapLabsVersion(version: string): boolean {
  return FORK_VERSION.test(version.trim())
}

/** Why the version: packaging stamps it into the app bundle, so no environment variable can re-point an installed build. */
export function isSwapLabsBuild(): boolean {
  return isSwapLabsVersion(getAppEnvironment().getVersion())
}

/** Whether a paired server's version orders against this client's: both the fork's, or neither. */
export function sameReleaseSeries(serverVersion: string | null, clientVersion: string): boolean {
  return isSwapLabsVersion(serverVersion ?? '') === isSwapLabsVersion(clientVersion)
}

/** `swaplabs-v1.4.198-rc.1+202609241530.resume.1` to `1.4.198-rc.1.swaplabs.202609241530.resume.1`. */
export function swapLabsTagToVersion(tag: string): string | null {
  const [, core, rc, stamp] = tag.match(FORK_TAG) ?? []
  return core ? `${core}-${rc ? `${rc}.` : ''}swaplabs.${stamp}` : null
}

export function swapLabsVersionToTag(version: string): string | null {
  const [, core, rc, stamp] = version.trim().match(STAMPED_VERSION) ?? []
  return core ? `swaplabs-v${core}${rc ? `-${rc}` : ''}+${stamp}` : null
}

export function swapLabsReleasePageUrl(version: string): string {
  const tag = swapLabsVersionToTag(version)
  return tag ? `${RELEASES_URL}/tag/${encodeURIComponent(tag)}` : RELEASES_URL
}

/** The version whose release directory `url` names, or null for anything else. */
export function swapLabsDownloadUrlVersion(url: string): string | null {
  try {
    const { origin, pathname } = new URL(url)
    const path = `${origin}${pathname}`
    return path.startsWith(`${DOWNLOAD_BASE}/`)
      ? swapLabsTagToVersion(decodeURIComponent(path.slice(DOWNLOAD_BASE.length + 1)))
      : null
  } catch {
    return null
  }
}

export function releaseFeedUrl(upstreamUrl: string): string {
  return isSwapLabsBuild() ? `${RELEASES_URL}.atom` : upstreamUrl
}

export function releaseListRepo(upstreamRepo: string): string {
  return isSwapLabsBuild() ? REPO : upstreamRepo
}

/** The release an atom entry links to, in upstream's tag form; the fork's feed also lists mirrored `v*` tags. */
export function readFeedEntryTag(entry: string, upstreamHref: RegExp): string | undefined {
  if (!isSwapLabsBuild()) {
    return entry.match(upstreamHref)?.[1]
  }
  try {
    // The href carries `+` as `%2B`.
    return listedReleaseTag(decodeURIComponent(entry.match(FEED_TAG_HREF)?.[1] ?? '')) || undefined
  } catch {
    return undefined
  }
}

/** A listed release's tag in upstream's form; empty, which is no version, when it is not the fork's. */
export function listedReleaseTag(tagName: string): string {
  if (!isSwapLabsBuild()) {
    return tagName
  }
  const version = swapLabsTagToVersion(tagName)
  return version ? `v${version}` : ''
}

export function releaseDownloadUrl(upstreamBase: string, tag: string): string {
  if (!isSwapLabsBuild()) {
    return `${upstreamBase}/${encodeURIComponent(tag)}`
  }
  const forkTag = swapLabsVersionToTag(tag)
  if (!forkTag) {
    throw new Error(`"${tag}" is not a SwapLabs release.`)
  }
  return `${DOWNLOAD_BASE}/${encodeURIComponent(forkTag)}`
}

/** Why a cap: the manifest is read before anything in it is verified. An oversized one reads as empty, so its release is not ready. */
export async function readReleaseManifestText(response: Response): Promise<string> {
  if (!isSwapLabsBuild()) {
    return response.text()
  }
  try {
    return await readFetchResponseTextWithinLimit(response, MAC_SELF_UPDATE_MAX_MANIFEST_BYTES)
  } catch (error) {
    if (error instanceof FetchResponseBodyTooLargeError) {
      return ''
    }
    throw error
  }
}

const replacedFeedUrls = new Set<string>()

/** The last step before an updater gets a feed: a fork build installs only from the fork's releases or a local build. */
export function guardedFeedUrl(url: string): string {
  if (!isSwapLabsBuild() || swapLabsDownloadUrlVersion(url) !== null || isLoopbackUrl(url)) {
    return url
  }
  // Why not the placeholder: every launch asks for it, and the log is for a feed nothing should have asked for.
  if (url !== UPSTREAM_PLACEHOLDER_FEED_URL && !replacedFeedUrls.has(url)) {
    replacedFeedUrls.add(url)
    console.warn(`[updater] not a SwapLabs release feed, so it offers nothing: ${url}`)
  }
  return INERT_FEED_URL
}

function isLoopbackUrl(url: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(url).hostname)
  } catch {
    return false
  }
}

type ForkLookupOptions = {
  includePrerelease?: true
  releaseFilter?: undefined
  minimumVersion?: string
  failOnHistoryError?: true
}

/** Every fork release is a prerelease. A minimum sends upstream's lookup to GitHub's release list when the feed names no release to offer. */
export function forkLookupOptions(delayDays: number, policyMinimum?: string): ForkLookupOptions {
  if (!isSwapLabsBuild()) {
    return {}
  }
  if (delayDays > 0) {
    // A delayed lookup already reads that list, and a minimum of the fork's own would waive the delay.
    return { includePrerelease: true, releaseFilter: undefined }
  }
  return {
    includePrerelease: true,
    releaseFilter: undefined,
    // Why: "nothing newer" is then never the answer to a list that could not be read.
    failOnHistoryError: true,
    // Why not over a team's minimum: a release below it must stay ineligible.
    ...(policyMinimum ? {} : { minimumVersion: '0.0.0' })
  }
}

type ReleaseLookup = {
  state: string
  hadChannelCandidates?: boolean
  releaseDelay?: { heldRelease: unknown; hasTag?: (tag: string) => boolean }
}

/** Whether "nothing newer" is an answer: an undelayed lookup fails on a list it could not read, a delayed one must have read a fork release. */
export function comparedForkRelease(lookup: ReleaseLookup, currentVersion: string): boolean {
  return (
    lookup.state === 'no-newer' &&
    (lookup.releaseDelay === undefined ||
      lookup.hadChannelCandidates === true ||
      Boolean(lookup.releaseDelay.heldRelease) ||
      lookup.releaseDelay.hasTag?.(`v${currentVersion}`) === true)
  )
}
