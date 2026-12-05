import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'
import { normalizeTagToVersion } from '../../../shared/updater/release-channel'
import { PRIMARY_RELEASE_SOURCE, type ReleaseSource } from '../../../shared/updater/release-sources'
import { compareVersions, isPrereleaseVersion, isValidVersion } from './updater-fallback'
import {
  probeReleaseManifest,
  requestReleaseHead,
  type PlatformManifestStatus
} from './updater-release-readiness'
import { raceWithAbort } from './updater-release-delay'
import { isHeldForDaemonProtocol } from './updater-daemon-protocol-hold'
import { getLatestReleasePageUrl, getReleaseTagPathPattern } from '../../updater-release-urls'

const inFlightLatestReleaseTags = new Map<string, Promise<string | null>>()

async function resolveLatestStableTagName(
  source: ReleaseSource,
  signal?: AbortSignal
): Promise<string | null> {
  if (signal?.aborted) {
    return null
  }
  const existing = inFlightLatestReleaseTags.get(source.id)
  if (existing) {
    return raceWithAbort(existing, signal)
  }
  const load = (async (): Promise<string | null> => {
    try {
      // Resolve only the release-page redirect; installer redirects continue on to signed storage URLs.
      const latestUrl = getLatestReleasePageUrl(source)
      const response = await requestReleaseHead(latestUrl, 'manual')
      if (!response?.redirectUrl || response.statusCode < 300 || response.statusCode >= 400) {
        return null
      }
      const target = new URL(response.redirectUrl, latestUrl)
      const match = target.pathname.match(getReleaseTagPathPattern(source))
      if (target.origin !== 'https://github.com' || !match) {
        return null
      }
      const tag = decodeURIComponent(match[1])
      const version = normalizeTagToVersion(tag)
      return !isValidVersion(version) || isPrereleaseVersion(version) ? null : tag
    } catch {
      return null
    }
  })()
  inFlightLatestReleaseTags.set(source.id, load)
  void load.finally(() => {
    if (inFlightLatestReleaseTags.get(source.id) === load) {
      inFlightLatestReleaseTags.delete(source.id)
    }
  })
  return raceWithAbort(load, signal)
}

export type LatestStableReleaseTagResult = {
  tag: string | null
  /** The latest stable tag, held because it would downgrade the daemon protocol. */
  daemonProtocolHeldTag?: string
  /** The latest stable tag when it is newer than currentVersion but its asset is not ready. */
  notReadyTag?: string
}

export async function fetchLatestStableReleaseTag(
  currentVersion: string,
  runningDaemonProtocolVersion: number = PROTOCOL_VERSION,
  options: {
    /** LOCAL: the source whose latest release to read; defaults to the primary. */
    source?: ReleaseSource
    probeTagReadiness?: (tag: string, signal?: AbortSignal) => Promise<PlatformManifestStatus>
    skipDaemonProtocolHold?: boolean
    signal?: AbortSignal
  } = {}
): Promise<LatestStableReleaseTagResult> {
  if (options.signal?.aborted) {
    return { tag: null }
  }
  const source = options.source ?? PRIMARY_RELEASE_SOURCE
  try {
    const tag = await resolveLatestStableTagName(source, options.signal)
    if (!tag) {
      return { tag: null }
    }
    const version = normalizeTagToVersion(tag)
    const manifest = options.probeTagReadiness
      ? await options.probeTagReadiness(tag, options.signal)
      : await probeReleaseManifest(tag, source.repo, undefined, null, options.signal)
    if (manifest.readiness !== 'ready') {
      return manifest.readiness === 'not-ready' && compareVersions(version, currentVersion) > 0
        ? { tag: null, notReadyTag: tag }
        : { tag: null }
    }
    return !options.skipDaemonProtocolHold &&
      isHeldForDaemonProtocol(currentVersion, runningDaemonProtocolVersion, version, manifest)
      ? { tag: null, daemonProtocolHeldTag: tag }
      : { tag }
  } catch {
    return { tag: null }
  }
}
