import { PRIMARY_RELEASE_SOURCE, type ReleaseSource } from '../../../shared/updater/release-sources'
import { compareVersions, isPrereleaseVersion } from './updater-fallback'
import {
  AssetProbeBudget,
  type PlatformManifestStatus,
  type ReleaseManifestProbe
} from './updater-release-readiness'
import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'
import { isHeldForDaemonProtocol } from './updater-daemon-protocol-hold'
import { judgeCandidates, type ReleaseProbeScope } from '../../updater-release-tag-manifest'
import {
  fetchReleaseFeedEntries,
  resolveVersionsFromManifests
} from './updater-release-feed-entries'

import type { UpdaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import {
  applyReleaseDelay,
  fetchOlderReleaseTagsWithStatus,
  isReleaseOldEnough,
  mergeDatedReleaseTags,
  type DatedReleaseTag,
  type ReleaseDelayResult
} from './updater-release-delay'

export {
  verifyReleaseTagManifest,
  type ReleaseTagManifestVerdict,
  type ReleaseTagTarget
} from '../../updater-release-tag-manifest'

const MAX_MANIFEST_PROBE_CANDIDATES = 6

export function normalizeTagToVersion(tag: string): string {
  return tag.replace(/^v/i, '')
}

type ReleaseFeedTag = DatedReleaseTag

export function isPerfPrereleaseTag(tag: string): boolean {
  const version = normalizeTagToVersion(tag)
  const match = version.match(/^\d+\.\d+\.\d+-([0-9A-Za-z-.]+)(?:\+[0-9A-Za-z-.]+)?$/)
  const identifiers = match?.[1]?.split('.') ?? []
  return (
    identifiers.length === 3 &&
    identifiers[0] === 'rc' &&
    /^\d+$/.test(identifiers[1]) &&
    identifiers[2] === 'perf'
  )
}

// Concrete tags keep manifests and downloaded assets on the same release.
export type FetchNewerReleaseTagOptions = {
  includePrerelease?: boolean
  releaseFilter?: 'perf'
  /** The source whose feed to read; defaults to the primary, whose semantics are unchanged. */
  source?: ReleaseSource
  /** User update delay: only releases public at least this long are offered. */
  minReleaseAgeMs?: number
  minimumVersion?: string
  now?: number
  /** Defaults to the running build's protocol; candidates below it are never offered. */
  runningDaemonProtocolVersion?: number
  /** Custom asset readiness probe (e.g. remote platform manifests or headless checksums). */
  probeManifestStatus?: (tag: string, signal?: AbortSignal) => Promise<PlatformManifestStatus>
  /** Target platform for REST history fallback when checking a paired server on another OS. */
  platform?: NodeJS.Platform
  /** Required asset name for REST history fallback (e.g. headless server checksums). */
  requiredAsset?: string
  /** Skip local daemon protocol hold when resolving a tag for a remote host. */
  skipDaemonProtocolHold?: boolean
  /** Surface REST history failures as unavailable instead of falling back to Atom-only results. */
  failOnHistoryError?: boolean
  signal?: AbortSignal
}

type FetchNewerReleaseTagsBaseResult =
  | { tags: string[]; state: 'ready' }
  | {
      tags: string[]
      state: 'no-newer'
      daemonProtocolHeldTag?: string
      hadChannelCandidates?: boolean
    }
  | { tags: string[]; state: 'not-ready'; lastGoodTag?: string }
  | {
      tags: string[]
      state: 'unavailable'
      unavailableReason: 'feed' | 'manifest'
      codedFailure?: UpdaterCodedMessage
    }

export type FetchNewerReleaseTagsResult = FetchNewerReleaseTagsBaseResult & {
  releaseDelay?: ReleaseDelayResult
}

export async function fetchNewerReleaseTag(
  currentVersion: string,
  options: FetchNewerReleaseTagOptions = {}
): Promise<string | null> {
  return (await fetchNewerReleaseTags(currentVersion, 1, options))[0] ?? null
}

export async function fetchNewerReleaseTags(
  currentVersion: string,
  maxTags: number,
  options: FetchNewerReleaseTagOptions = {}
): Promise<string[]> {
  return (await fetchNewerReleaseTagsWithReadiness(currentVersion, maxTags, options)).tags
}

export async function fetchNewerReleaseTagsWithReadiness(
  currentVersion: string,
  maxTags: number,
  options: FetchNewerReleaseTagOptions = {}
): Promise<FetchNewerReleaseTagsResult> {
  const source = options.source ?? PRIMARY_RELEASE_SOURCE
  const isPrimarySource = source.prereleaseIdentifier === null
  // Why: a non-primary source publishes every build as a prerelease, so a stable-only check would find nothing.
  const includePrerelease = isPrimarySource ? (options.includePrerelease ?? true) : true
  const runningProtocol = options.runningDaemonProtocolVersion ?? PROTOCOL_VERSION
  const signal = options.signal
  if (maxTags <= 0) {
    return { tags: [], state: 'no-newer' }
  }
  const entries = await fetchReleaseFeedEntries(source, signal)
  if (!entries || signal?.aborted) {
    return { tags: [], state: 'unavailable', unavailableReason: 'feed' }
  }
  const probes = new Map<string, ReleaseManifestProbe>()
  // Why one budget for the whole check: every manifest probed below shares its asset HEAD slots.
  const assetProbes = new AssetProbeBudget()
  const tags: ReleaseFeedTag[] = entries.flatMap(({ tag, version, releasedAt }) =>
    version ? [{ tag, version, releasedAt }] : []
  )
  if (!isPrimarySource) {
    tags.push(...(await resolveVersionsFromManifests(entries, source, probes, assetProbes)))
  }
  tags.sort((left, right) => compareVersions(right.version, left.version))

  // Why: only the primary source publishes perf builds.
  const releaseFilter = isPrimarySource ? options.releaseFilter : undefined
  const resolveOptions: ResolveNewerReleaseTagsOptions = {
    scope: { source, probes, assetProbes },
    runningProtocol,
    probeManifestStatus: options.probeManifestStatus,
    skipDaemonProtocolHold: options.skipDaemonProtocolHold === true,
    signal
  }
  const minimum = options.minimumVersion
  const candidates = (list: ReleaseFeedTag[]): ReleaseFeedTag[] => {
    const channel = selectChannelCandidates(list, includePrerelease, releaseFilter)
    return minimum
      ? channel.filter(({ version }) => compareVersions(version, minimum) >= 0)
      : channel
  }
  const channelCandidates = candidates(tags)
  if (!options.minReleaseAgeMs || options.minReleaseAgeMs <= 0) {
    // LOCAL: the REST list is the primary repo's, so only the primary source reads it.
    if (channelCandidates.length || !minimum || !isPrimarySource) {
      return resolveNewerReleaseTags(channelCandidates, currentVersion, maxTags, resolveOptions)
    }
    const older = await fetchOlderReleaseTagsWithStatus(
      (list) => candidates(list).length > 0,
      options.now ?? Date.now(),
      options
    )
    if (signal?.aborted || (older.tags === null && options.failOnHistoryError)) {
      return {
        tags: [],
        state: 'unavailable',
        unavailableReason: 'feed',
        ...(older.codedFailure ? { codedFailure: older.codedFailure } : {})
      }
    }
    return resolveNewerReleaseTags(
      candidates(mergeDatedReleaseTags(tags, older.tags ?? [])),
      currentVersion,
      maxTags,
      resolveOptions
    )
  }
  const now = options.now ?? Date.now()
  const cutoff = now - options.minReleaseAgeMs
  // Newest-first lists settle the delay at an aged-out newer release or our own release; an older
  // line's recent maintenance release does not prove that history is complete.
  const settlesDelay = (list: ReleaseFeedTag[]): boolean =>
    list.some(({ version }) => compareVersions(version, currentVersion) === 0) ||
    candidates(list).some(
      (entry) =>
        isReleaseOldEnough(entry, cutoff) && compareVersions(entry.version, currentVersion) > 0
    ) ||
    (minimum !== undefined &&
      candidates(list).some(({ version }) => compareVersions(version, minimum) === 0))
  // Atom keeps only ~10 entries, so an aged-out release may predate it.
  // Judge REST pages through the merge so Atom's later `updated` time wins, as it does below.
  // LOCAL: the REST list is the primary repo's, so only the primary source reads it.
  const needsOlderTags = isPrimarySource && !settlesDelay(tags)
  const olderResult = needsOlderTags
    ? await fetchOlderReleaseTagsWithStatus(
        (older) => settlesDelay(mergeDatedReleaseTags(tags, older)),
        now,
        options
      )
    : null
  if (signal?.aborted) {
    return { tags: [], state: 'unavailable', unavailableReason: 'feed' }
  }
  const olderTags = olderResult?.tags ?? null
  const allTags = olderTags ? mergeDatedReleaseTags(tags, olderTags) : tags
  const allCandidates = candidates(allTags)
  const { eligible, releaseDelay } = applyReleaseDelay(
    allCandidates,
    allTags,
    currentVersion,
    options.minReleaseAgeMs,
    now
  )
  const bypassDelayForMinimum = minimum !== undefined && eligible.length === 0
  const result = await resolveNewerReleaseTags(
    bypassDelayForMinimum ? allCandidates.toReversed() : eligible,
    currentVersion,
    bypassDelayForMinimum ? 1 : maxTags,
    resolveOptions
  )
  const historyFailed = needsOlderTags && (olderResult === null || olderResult.tags === null)
  const hasUsableTarget =
    result.tags.length > 0 ||
    (result.state === 'not-ready' &&
      result.lastGoodTag !== undefined &&
      compareVersions(normalizeTagToVersion(result.lastGoodTag), currentVersion) > 0)
  if (historyFailed && options.failOnHistoryError && !hasUsableTarget) {
    return {
      tags: [],
      state: 'unavailable',
      unavailableReason: 'feed',
      ...(olderResult?.codedFailure ? { codedFailure: olderResult.codedFailure } : {})
    }
  }
  return { ...result, releaseDelay }
}

// Perf builds require explicit opt-in, even when semver considers them newer.
function selectChannelCandidates(
  tags: ReleaseFeedTag[],
  includePrerelease: boolean,
  releaseFilter: FetchNewerReleaseTagOptions['releaseFilter']
): ReleaseFeedTag[] {
  if (releaseFilter === 'perf') {
    return tags.filter(({ tag }) => isPerfPrereleaseTag(tag))
  }
  return includePrerelease
    ? tags.filter(({ tag }) => !isPerfPrereleaseTag(tag))
    : tags.filter(({ version }) => !isPrereleaseVersion(version))
}

type ResolveNewerReleaseTagsOptions = {
  scope: ReleaseProbeScope
  runningProtocol: number
  probeManifestStatus?: (tag: string, signal?: AbortSignal) => Promise<PlatformManifestStatus>
  skipDaemonProtocolHold: boolean
  signal?: AbortSignal
}

async function resolveNewerReleaseTags(
  candidates: ReleaseFeedTag[],
  currentVersion: string,
  maxTags: number,
  options: ResolveNewerReleaseTagsOptions
): Promise<FetchNewerReleaseTagsBaseResult> {
  const { scope, runningProtocol, probeManifestStatus, skipDaemonProtocolHold, signal } = options
  if (signal?.aborted) {
    return { tags: [], state: 'unavailable', unavailableReason: 'manifest' }
  }
  const newestNewerIndex = candidates.findIndex(
    ({ version }) => compareVersions(version, currentVersion) > 0
  )
  if (newestNewerIndex === -1) {
    return { tags: [], state: 'no-newer', hadChannelCandidates: candidates.length > 0 }
  }

  // Bound probes when cancelled releases leave multiple entries without manifests.
  const probeCandidates = candidates.slice(
    newestNewerIndex,
    newestNewerIndex + MAX_MANIFEST_PROBE_CANDIDATES
  )
  const judged = await judgeCandidates(probeCandidates, scope, probeManifestStatus, signal)
  const probed = judged.map((candidate) => ({
    ...candidate,
    held:
      !skipDaemonProtocolHold &&
      isHeldForDaemonProtocol(currentVersion, runningProtocol, candidate.version, candidate)
  }))
  // Held releases are skipped outright so they never become the offer, fallback, or last-good feed.
  const manifestResults = probed.filter(({ held }) => !held)
  const daemonProtocolHeldTag = probed.find(({ held }) => held)?.tag
  if (
    daemonProtocolHeldTag &&
    !manifestResults.some(({ version }) => compareVersions(version, currentVersion) > 0)
  ) {
    return { tags: [], state: 'no-newer', daemonProtocolHeldTag }
  }
  // Why not-ready rather than no-newer: the primary source answers no-newer by pinning the tag
  // GitHub's /releases/latest names, which is the very release skipped above. A verified
  // last-good tag gives electron-updater a real result instead, and the publishing-window retry
  // notices a re-upload under the same tag.
  if (!manifestResults.some(({ version }) => compareVersions(version, currentVersion) > 0)) {
    const lastGoodTag = manifestResults.find(({ readiness }) => readiness === 'ready')?.tag
    return lastGoodTag
      ? { tags: [], state: 'not-ready', lastGoodTag }
      : { tags: [], state: 'not-ready' }
  }

  const primaryIndex = manifestResults.findIndex(
    ({ readiness, version }) =>
      readiness === 'ready' && compareVersions(version, currentVersion) > 0
  )
  if (primaryIndex === -1) {
    if (manifestResults[0]?.readiness === 'unavailable') {
      return { tags: [], state: 'unavailable', unavailableReason: 'manifest' }
    }
    const lastGoodTag = manifestResults.find(({ readiness }) => readiness === 'ready')?.tag
    return lastGoodTag
      ? { tags: [], state: 'not-ready', lastGoodTag }
      : { tags: [], state: 'not-ready' }
  }

  if (primaryIndex > 0) {
    if (manifestResults[0]?.readiness === 'unavailable') {
      return { tags: [], state: 'unavailable', unavailableReason: 'manifest' }
    }
    return { tags: [], state: 'not-ready', lastGoodTag: manifestResults[primaryIndex].tag }
  }

  return {
    tags: manifestResults
      .slice(primaryIndex)
      .filter(({ readiness }) => readiness === 'ready')
      .slice(0, maxTags)
      .map(({ tag }) => tag),
    state: 'ready'
  }
}
