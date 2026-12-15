import { compareAppVersions, isValidAppVersion } from '../app-lifecycle/identity/app-version'
import {
  PRIMARY_RELEASE_SOURCE,
  getReleaseSourceOrPrimary,
  getReleaseSourceVersionPattern,
  getVersionReleaseSource,
  type ReleaseSourceId
} from './release-sources'

export type ReleaseChannel = 'stable' | 'rc' | 'hourly' | 'adhoc'

export const RELEASE_CHANNELS: readonly ReleaseChannel[] = ['stable', 'rc', 'hourly', 'adhoc']

export const RELEASE_CHANNEL_LABELS: Readonly<Record<ReleaseChannel, string>> = {
  stable: 'Stable',
  rc: 'RC',
  hourly: 'Hourly',
  adhoc: 'Adhoc'
}

/** Keep dev tags out of the 10-entry main releases feed, where hourlies would evict stable/RC updates. */
export const HOURLY_RELEASE_REPO = 'stablyai/orca-hourly'
export const ADHOC_RELEASE_REPO = 'stablyai/orca-adhoc'
/** The primary release source's repo; a fork build's own source is looked up per version instead. */
export const MAIN_RELEASE_REPO = PRIMARY_RELEASE_SOURCE.repo

/** The dev channels, each published to its own repo rather than the main one. */
const DEDICATED_REPO_CHANNELS = ['hourly', 'adhoc'] as const

export type DedicatedRepoChannel = (typeof DEDICATED_REPO_CHANNELS)[number]

const CHANNEL_RELEASE_REPOS: Record<ReleaseChannel, string> = {
  stable: MAIN_RELEASE_REPO,
  rc: MAIN_RELEASE_REPO,
  hourly: HOURLY_RELEASE_REPO,
  adhoc: ADHOC_RELEASE_REPO
}

export function isReleaseChannel(value: unknown): value is ReleaseChannel {
  return typeof value === 'string' && RELEASE_CHANNELS.includes(value as ReleaseChannel)
}

/** True for channels published outside the main repo. The updater reports these
 *  as a distinct source so a pinned dev build is never mistaken for a release. */
export function hasDedicatedReleaseRepo(channel: ReleaseChannel): channel is DedicatedRepoChannel {
  return (DEDICATED_REPO_CHANNELS as readonly ReleaseChannel[]).includes(channel)
}

/** Repository separation does not imply platform availability; dev workflows publish macOS, Windows x64, and Linux. */
const DEV_CHANNEL_PLATFORMS: Readonly<Record<DedicatedRepoChannel, readonly NodeJS.Platform[]>> = {
  hourly: ['darwin', 'win32', 'linux'],
  adhoc: ['darwin', 'win32', 'linux']
}

/** Shared availability copy must stay aligned with the platform table. */
export const DEV_CHANNEL_PLATFORM_LABEL = 'macOS, Windows, and Linux'

/** Bridge update channels for signed Windows stable/RC builds; pre-bridge clients keep `latest*.yml`. */
export const WINDOWS_X64_UPDATE_CHANNEL = 'stable'
export const WINDOWS_ARM64_UPDATE_CHANNEL = 'stable-arm64'
export const LEGACY_WINDOWS_X64_UPDATE_CHANNEL = 'latest'
export const LEGACY_WINDOWS_ARM64_UPDATE_CHANNEL = 'latest-arm64'

function isWindowsArm64Build(platform: NodeJS.Platform, arch: string | undefined): boolean {
  return platform === 'win32' && arch === 'arm64'
}

/** Share platform gating across picker and update checks. */
export function isChannelSupportedOnPlatform(
  channel: ReleaseChannel,
  platform: NodeJS.Platform,
  arch?: string
): boolean {
  if (!hasDedicatedReleaseRepo(channel)) {
    return true
  }
  // Dev workflows build Windows x64 only.
  if (isWindowsArm64Build(platform, arch)) {
    return false
  }
  return DEV_CHANNEL_PLATFORMS[channel].includes(platform)
}

/** Windows signed apps reject unsigned dev installers using installed publisherName; future builds cannot fix that baked-in policy.
 * Dev apps omit the name and can switch out freely; only entry from signed builds needs manual install. Unknown running versions
 * conservatively assume signed. Signing approval takes hours and cannot fit dev cadence. */
export function requiresManualDevChannelInstall(options: {
  platform: NodeJS.Platform
  runningChannel: ReleaseChannel | null
  targetChannel: ReleaseChannel
}): boolean {
  const { platform, runningChannel, targetChannel } = options
  if (platform !== 'win32' || !hasDedicatedReleaseRepo(targetChannel)) {
    return false
  }
  return runningChannel === null || !hasDedicatedReleaseRepo(runningChannel)
}

/**
 * The repo that publishes `channel` for `source`. Dev channels hang off the
 * primary source only; every other source is one series in one repo.
 */
export function getReleaseRepoForChannel(
  channel: ReleaseChannel,
  sourceId: ReleaseSourceId | null = null
): string {
  const source = getReleaseSourceOrPrimary(sourceId)
  if (source.id === PRIMARY_RELEASE_SOURCE.id) {
    return CHANNEL_RELEASE_REPOS[channel]
  }
  return source.repo
}

export function normalizeTagToVersion(tag: string): string {
  return tag.replace(/^v/i, '')
}

/** Timestamp versions prevent electron-updater treating successive builds as identical (1.4.160-hourly.202607281400). */
const HOURLY_VERSION = /^\d+\.\d+\.\d+-hourly\.(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/

/** Use second-resolution adhoc stamps: concurrent branch dispatches lack hourly serialization and can collide within a minute. */
const ADHOC_VERSION = /^\d+\.\d+\.\d+-adhoc\.(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/

/** Anchor the whole version so garbage prefixes cannot parse as valid build stamps. */
function parseStampedVersion(version: string, pattern: RegExp): Date | null {
  const match = normalizeTagToVersion(version).match(pattern)
  if (!match) {
    return null
  }
  const [year, month, day, hour, minute, second = 0] = match.slice(1).map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day, hour, minute, second))
  // Round-trip components because Date.UTC normalizes impossible dates (February 30→March 2).
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day ||
    parsed.getUTCHours() !== hour ||
    parsed.getUTCMinutes() !== minute ||
    parsed.getUTCSeconds() !== second
  ) {
    return null
  }
  return parsed
}

export function isHourlyVersion(version: string): boolean {
  return HOURLY_VERSION.test(normalizeTagToVersion(version))
}

export function isAdhocVersion(version: string): boolean {
  return ADHOC_VERSION.test(normalizeTagToVersion(version))
}

export function parseHourlyVersionStamp(version: string): Date | null {
  return parseStampedVersion(version, HOURLY_VERSION)
}

export function parseAdhocVersionStamp(version: string): Date | null {
  return parseStampedVersion(version, ADHOC_VERSION)
}

/** Read any dev build timestamp so picker rows need no per-channel branching. */
export function parseDevBuildStamp(version: string): Date | null {
  return parseHourlyVersionStamp(version) ?? parseAdhocVersionStamp(version)
}

/** The minute stamp of a non-primary source build (`1.4.197-swaplabs.202609241530`), else null. */
export function parseSourceBuildStamp(version: string): Date | null {
  const sourceId = getVersionReleaseSource(version)
  const pattern = sourceId
    ? getReleaseSourceVersionPattern(getReleaseSourceOrPrimary(sourceId))
    : null
  return pattern ? parseStampedVersion(version, pattern) : null
}

/** Cut time of any stamped build — dev channel or source series — for ordering. */
export function parseReleaseBuildStamp(version: string): Date | null {
  return parseDevBuildStamp(version) ?? parseSourceBuildStamp(version)
}

export function getVersionChannel(version: string): ReleaseChannel | null {
  const normalized = normalizeTagToVersion(version)
  if (!isValidAppVersion(normalized)) {
    return null
  }
  // Why: a non-primary source is one series with no rc/stable split, and its
  // versions are prereleases that the catch-all below would otherwise file under rc.
  const sourceId = getVersionReleaseSource(normalized)
  if (sourceId !== null && sourceId !== PRIMARY_RELEASE_SOURCE.id) {
    return 'stable'
  }
  if (isHourlyVersion(normalized)) {
    return 'hourly'
  }
  if (isAdhocVersion(normalized)) {
    return 'adhoc'
  }
  // Why the dev channels are tested first: they are prereleases too, so this
  // catch-all would otherwise file every one of them under rc.
  return normalized.includes('-') ? 'rc' : 'stable'
}

/** Dev tags need their publishing repo or links 404. Missing versions use the releases list; latest can fail during GitHub API degradation. */
export function getReleaseNotesUrlForVersion(version: string | null): string {
  const sourceId = version ? getVersionReleaseSource(version) : null
  const channel = version ? getVersionChannel(version) : null
  const repo = channel ? getReleaseRepoForChannel(channel, sourceId) : MAIN_RELEASE_REPO
  // Why the listing for other sources: their tags are not `v<version>`, so a tag URL cannot be derived.
  return version && (sourceId === null || sourceId === PRIMARY_RELEASE_SOURCE.id)
    ? `https://github.com/${repo}/releases/tag/v${normalizeTagToVersion(version)}`
    : `https://github.com/${repo}/releases`
}

/** The slices the Linux release legs build; each publishes its own manifest and AppImage. */
const LINUX_RELEASE_ARCHITECTURES: readonly NodeJS.Architecture[] = ['x64', 'arm64']

/** Require each platform’s updater manifest: missing/in-progress platform legs must not offer picker entries whose downloads 404. */
const PLATFORM_UPDATE_MANIFESTS: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: ['latest-mac.yml'],
  win32: [`${WINDOWS_X64_UPDATE_CHANNEL}.yml`, `${WINDOWS_ARM64_UPDATE_CHANNEL}.yml`],
  // Both, because one release carries x64 and arm64 and either makes it installable.
  linux: LINUX_RELEASE_ARCHITECTURES.map((arch) => getUpdateManifestName('linux', arch))
}

/**
 * The manifest the updater running on one slice fetches. electron-builder suffixes
 * only Linux manifests by architecture, and only off x64 (`latest-linux-arm64.yml`);
 * macOS lists every slice in one file, and Windows ARM64 publishes on its own channel.
 */
export function getUpdateManifestName(
  platform: NodeJS.Platform,
  arch: NodeJS.Architecture
): string {
  if (platform === 'darwin') {
    return 'latest-mac.yml'
  }
  if (platform === 'linux') {
    return arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${arch}.yml`
  }
  if (isWindowsArm64Build(platform, arch)) {
    return `${WINDOWS_ARM64_UPDATE_CHANNEL}.yml`
  }
  return `${WINDOWS_X64_UPDATE_CHANNEL}.yml`
}

export function getUpdateManifestNamesForPlatform(
  platform: NodeJS.Platform,
  arch?: string,
  channel?: ReleaseChannel
): readonly string[] {
  if (platform === 'win32') {
    // Unsigned dev channels (hourly/adhoc) live in dedicated repos and remain on latest.yml.
    if (channel && hasDedicatedReleaseRepo(channel)) {
      return [`${LEGACY_WINDOWS_X64_UPDATE_CHANNEL}.yml`]
    }
    if (isWindowsArm64Build(platform, arch)) {
      return [`${WINDOWS_ARM64_UPDATE_CHANNEL}.yml`]
    }
    if (arch) {
      return [`${WINDOWS_X64_UPDATE_CHANNEL}.yml`]
    }
    return PLATFORM_UPDATE_MANIFESTS.win32 ?? []
  }
  if (platform === 'linux' && arch) {
    return [arch === 'x64' ? 'latest-linux.yml' : `latest-linux-${arch}.yml`]
  }
  return PLATFORM_UPDATE_MANIFESTS[platform] ?? []
}

/** True when the release carries an artifact this platform's updater can install.
 *  Windows main-repo releases accept legacy `latest*.yml` alongside `stable*.yml` so compatible
 *  pre-bridge historical builds remain selectable in the release picker (pinned switching falls back
 *  to `latest*.yml` only when `stable*.yml` is 404). */
export function hasInstallableArtifactForPlatform(
  platform: NodeJS.Platform,
  assetNames: readonly string[],
  arch?: string,
  channel?: ReleaseChannel
): boolean {
  const manifests = [...getUpdateManifestNamesForPlatform(platform, arch, channel)]
  if (platform === 'win32' && !(channel && hasDedicatedReleaseRepo(channel))) {
    if (isWindowsArm64Build(platform, arch)) {
      manifests.push(`${LEGACY_WINDOWS_ARM64_UPDATE_CHANNEL}.yml`)
    } else if (arch) {
      manifests.push(`${LEGACY_WINDOWS_X64_UPDATE_CHANNEL}.yml`)
    } else {
      manifests.push(
        `${LEGACY_WINDOWS_X64_UPDATE_CHANNEL}.yml`,
        `${LEGACY_WINDOWS_ARM64_UPDATE_CHANNEL}.yml`
      )
    }
  }
  // Unknown platforms should fail with a download explanation rather than an empty picker.
  if (manifests.length === 0) {
    return true
  }
  return manifests.some((manifest) => assetNames.includes(manifest))
}

/** Match electron-builder’s runnable installer names for manual bootstrap when in-app switching cannot work. */
const PLATFORM_INSTALLER_PATTERNS: Partial<Record<NodeJS.Platform, RegExp>> = {
  win32: /windows-setup\.exe$/i
}

/** macOS publishes one DMG per slice (`orca-macos-<arch>.dmg`), and only the running slice's installs. */
const MAC_SLICE_INSTALLER_PATTERNS: Partial<Record<NodeJS.Architecture, RegExp>> = {
  arm64: /-arm64\.dmg$/i,
  x64: /-x64\.dmg$/i
}

/** Kept off the x64 `windows-setup.exe` suffix so shipped x64 pickers never match it. */
const WINDOWS_ARM64_INSTALLER_PATTERN = /windows-setup-arm64\.exe$/i
const LINUX_ARM64_INSTALLER_PATTERN = /linux-arm64\.AppImage$/i
const LINUX_X64_INSTALLER_PATTERN = /linux\.AppImage$/i

export function findInstallerAssetName(
  platform: NodeJS.Platform,
  assetNames: readonly string[],
  arch: NodeJS.Architecture
): string | null {
  const pattern = isWindowsArm64Build(platform, arch)
    ? WINDOWS_ARM64_INSTALLER_PATTERN
    : platform === 'darwin'
      ? MAC_SLICE_INSTALLER_PATTERNS[arch]
      : platform === 'linux' && arch === 'arm64'
        ? LINUX_ARM64_INSTALLER_PATTERN
        : platform === 'linux' && arch === 'x64'
          ? LINUX_X64_INSTALLER_PATTERN
          : PLATFORM_INSTALLER_PATTERNS[platform]
  if (!pattern) {
    return null
  }
  return assetNames.find((name) => pattern.test(name)) ?? null
}

export type ReleaseBuild = {
  tag: string
  version: string
  channel: ReleaseChannel
  /** Null for missing/tag-repeated titles so the picker distinguishes workflow names from unnamed builds. */
  name: string | null
  publishedAt: string | null
  releaseUrl: string
  /** Platform installer, null when unpublished; signed Windows builds use this to bootstrap unsigned dev channels. */
  installerUrl: string | null
}

/**
 * Build-time order for two stamped versions, or null when either carries no stamp
 * or both were cut in the same minute. Dev build base versions can move backwards
 * when a branch was cut before the latest main build, and a source series orders
 * by its stamp too, so the stamp — not semver — is the meaningful "newer" signal.
 */
function compareBuildStamps(left: string, right: string): number | null {
  const leftStamp = parseReleaseBuildStamp(left)?.getTime() ?? null
  const rightStamp = parseReleaseBuildStamp(right)?.getTime() ?? null
  if (leftStamp === null || rightStamp === null || leftStamp === rightStamp) {
    return null
  }
  return leftStamp - rightStamp
}

/**
 * Positive when `left` is the newer build of one series: by stamp for stamped
 * builds, by semver otherwise. Only meaningful within a source; across sources
 * the version strings do not order (a fork build is semver-below upstream stable).
 */
export function compareReleaseVersions(left: string, right: string): number {
  return compareBuildStamps(left, right) ?? compareAppVersions(left, right)
}

/** Newest first, so the picker's first row is always the channel's current tip. */
export function sortReleaseBuildsNewestFirst(builds: ReleaseBuild[]): ReleaseBuild[] {
  return [...builds].sort((left, right) => {
    const byStamp = compareBuildStamps(right.version, left.version)
    if (byStamp !== null) {
      return byStamp
    }

    if (hasDedicatedReleaseRepo(left.channel) && hasDedicatedReleaseRepo(right.channel)) {
      const leftPublished = left.publishedAt ? Date.parse(left.publishedAt) : Number.NaN
      const rightPublished = right.publishedAt ? Date.parse(right.publishedAt) : Number.NaN
      if (
        Number.isFinite(leftPublished) &&
        Number.isFinite(rightPublished) &&
        leftPublished !== rightPublished
      ) {
        return rightPublished - leftPublished
      }
    }

    return compareAppVersions(right.version, left.version)
  })
}
