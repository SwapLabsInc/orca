import { net } from 'electron'
import { parse } from 'yaml'
import {
  FetchResponseBodyTooLargeError,
  readFetchResponseTextWithinLimit
} from '../../../shared/network/fetch-response-body'
import { PrioritySemaphore } from '../../../shared/concurrency/priority-semaphore'
import {
  MAC_SELF_UPDATE_MAX_MANIFEST_BYTES,
  getMacSelfUpdateManifestName,
  getMacSelfUpdateSignatureName,
  getMacSelfUpdateZipName
} from '../../../shared/updater/mac-self-update-assets'
import {
  getUpdateManifestName,
  getUpdateManifestNamesForPlatform
} from '../../../shared/updater/release-channel'
import type { RemoteServerUpdateInstallMode } from '../../../shared/remote-runtime/host-catalog/remote-server-update'
import { readManifestDaemonProtocolVersion } from '../../../shared/updater/daemon-protocol-downgrade'
import { PRIMARY_RELEASE_SOURCE, type ReleaseSource } from '../../../shared/updater/release-sources'
import { answerProxyLoginOnce } from '../../network/electron-proxy-credentials'
import { getMainHttpClient } from '../../network/http-client'
import { isValidVersion } from './updater-fallback'
import { raceWithAbort } from './updater-release-delay'
import {
  getReleaseDownloadUrlForRepo,
  getReleaseDownloadUrlPatternForRepo
} from '../../updater-release-urls'

const inFlightAssetHeads = new Map<string, Promise<ReleaseReadiness>>()

export { getReleaseDownloadUrl } from '../../updater-release-urls'
export const FETCH_TIMEOUT_MS = 5000
const MAX_ASSET_PROBE_CONCURRENCY = 4

/**
 * The asset HEAD slots one update check may hold at once. Shared by every manifest the check
 * probes: a per-manifest cap still let six parallel manifests burst two dozen requests.
 */
export class AssetProbeBudget {
  private readonly slots = new PrioritySemaphore(MAX_ASSET_PROBE_CONCURRENCY)

  async run<T>(probe: () => Promise<T>): Promise<T> {
    const release = await this.slots.acquire(0)
    try {
      return await probe()
    } finally {
      release()
    }
  }
}

export function getPlatformManifestName(): string {
  return getUpdateManifestName(process.platform, process.arch)
}

export type ReleaseManifestProbe = PlatformManifestStatus & {
  /** The version the manifest declares, when it could be read; what electron-updater will install. */
  version: string | null
}

function getReleaseAssetUrl(repo: string, tag: string, assetName: string): string {
  return `${getReleaseDownloadUrlForRepo(repo, tag)}/${encodeURIComponent(assetName)}`
}

type ManifestAssetEntry = {
  url?: unknown
  path?: unknown
}

type ParsedManifest = {
  version?: unknown
  files?: ManifestAssetEntry[]
  path?: unknown
  /** LOCAL: the self-update manifest names its one zip here. */
  file?: unknown
}

function getManifestAssetNames(parsed: ParsedManifest | null): string[] {
  const names = new Set<string>()
  for (const file of Array.isArray(parsed?.files) ? parsed.files : []) {
    const value = typeof file.url === 'string' ? file.url : file.path
    if (typeof value === 'string' && value.trim()) {
      names.add(value.trim())
    }
  }
  if (typeof parsed?.path === 'string' && parsed.path.trim()) {
    names.add(parsed.path.trim())
  }
  if (typeof parsed?.file === 'string' && parsed.file.trim()) {
    names.add(parsed.file.trim())
  }
  return [...names]
}

function getManifestVersion(parsed: ParsedManifest | null): string | null {
  const version = typeof parsed?.version === 'string' ? parsed.version.trim() : ''
  return version && isValidVersion(version) ? version : null
}

type ReleaseReadiness = 'ready' | 'not-ready' | 'unavailable'

export type PlatformManifestStatus = {
  readiness: ReleaseReadiness
  daemonProtocolVersion: number | null
}

type ReleaseHeadResponse = { statusCode: number; redirectUrl?: string }

export function requestReleaseHead(
  assetUrl: string,
  redirect: 'manual' | 'follow' = 'manual',
  signal?: AbortSignal
): Promise<ReleaseHeadResponse | null> {
  if (signal?.aborted) {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    const request = net.request({ method: 'HEAD', url: assetUrl, redirect })
    const proxySession = getMainHttpClient().proxySession()
    if (proxySession) {
      answerProxyLoginOnce(request, proxySession)
    }
    let settled = false
    const onAbort = (): void => {
      try {
        request.abort()
      } catch {
        // The request may already have been cancelled by Electron.
      }
      settle(null)
    }
    const settle = (response: ReleaseHeadResponse | null): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timeout)
      signal?.removeEventListener('abort', onAbort)
      resolve(response)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const timeout = setTimeout(onAbort, FETCH_TIMEOUT_MS)

    if (redirect === 'manual') {
      request.on('redirect', (statusCode, _method, redirectUrl) => {
        // GitHub's redirect proves existence without fetching the signed storage URL.
        settle({ statusCode, redirectUrl })
      })
    }
    request.on('response', (response) => {
      settle({ statusCode: response.statusCode })
      // Release the unread response: a later loader error (e.g. a proxy 407's tunnel failure) would be unhandled on it.
      request.abort()
    })
    request.on('error', () => settle(null))
    try {
      request.end()
    } catch {
      settle(null)
    }
  })
}

async function getReleaseAssetReadiness(
  repo: string,
  tag: string,
  assetName: string,
  forceManualRedirect = false,
  signal?: AbortSignal
): Promise<ReleaseReadiness> {
  if (signal?.aborted) {
    return 'unavailable'
  }
  const key = `${repo}\0${tag}\0${assetName}\0${forceManualRedirect ? 1 : 0}`
  const existing = inFlightAssetHeads.get(key)
  if (existing) {
    return (await raceWithAbort(existing, signal)) ?? 'unavailable'
  }
  const isRelativeAsset = !/^https?:\/\//i.test(assetName)
  const isGitHubReleaseAsset =
    forceManualRedirect ||
    (process.platform === 'win32' &&
      (isRelativeAsset || getReleaseDownloadUrlPatternForRepo(repo).test(assetName)))
  const assetUrl = isRelativeAsset
    ? getReleaseAssetUrl(repo, tag, assetName.split('/').findLast(Boolean) ?? assetName)
    : assetName
  const load = (async (): Promise<ReleaseReadiness> => {
    // Why: net.fetch HEAD leaves its response without an error listener, so a proxy 407 would crash main.
    const response = await requestReleaseHead(assetUrl, isGitHubReleaseAsset ? 'manual' : 'follow')
    if (!response) {
      return 'unavailable'
    }
    const ready =
      response.redirectUrl !== undefined
        ? response.statusCode >= 300 && response.statusCode < 400
        : response.statusCode >= 200 && response.statusCode < 300
    return response.statusCode === 404 ? 'not-ready' : ready ? 'ready' : 'unavailable'
  })()
  inFlightAssetHeads.set(key, load)
  void load.finally(() => {
    if (inFlightAssetHeads.get(key) === load) {
      inFlightAssetHeads.delete(key)
    }
  })
  return (await raceWithAbort(load, signal)) ?? 'unavailable'
}

export const ORCA_SERVER_SHA256SUMS_ASSET = 'orca-server-sha256sums.txt'

export function isLinuxHeadlessServerTarget(target: {
  hostPlatform?: NodeJS.Platform
  installMode?: RemoteServerUpdateInstallMode
}): boolean {
  return target.hostPlatform === 'linux' && target.installMode === 'supervised-headless-serve'
}

export async function probeRemoteServerTagReadiness(
  tag: string,
  target: { hostPlatform?: NodeJS.Platform; installMode?: RemoteServerUpdateInstallMode },
  signal?: AbortSignal
): Promise<PlatformManifestStatus> {
  const assetNames = isLinuxHeadlessServerTarget(target)
    ? [ORCA_SERVER_SHA256SUMS_ASSET]
    : target.hostPlatform
      ? getUpdateManifestNamesForPlatform(target.hostPlatform)
      : []
  if (assetNames.length === 0) {
    return { readiness: 'ready', daemonProtocolVersion: null }
  }
  const results = await Promise.all(
    assetNames.map((assetName) =>
      getReleaseAssetReadiness(PRIMARY_RELEASE_SOURCE.repo, tag, assetName, true, signal)
    )
  )
  const readiness: ReleaseReadiness = results.includes('ready')
    ? 'ready'
    : results.includes('unavailable')
      ? 'unavailable'
      : 'not-ready'
  return { readiness, daemonProtocolVersion: null }
}

/** The primary source's tag on this platform, as the paired-server update policy probes it. */
export function getPlatformManifestStatus(
  tag: string,
  signal?: AbortSignal
): Promise<PlatformManifestStatus> {
  return probeReleaseManifest(tag, PRIMARY_RELEASE_SOURCE.repo, undefined, null, signal)
}

/**
 * Whether a release tag can be installed on this platform right now: its updater
 * manifest exists and every asset the manifest names answers.
 *
 * Why: cancelled/draft releases can appear in GitHub's atom feed before they have
 * updater manifests or the ZIP/exe/AppImage assets referenced by those
 * manifests. Pinning to those tags makes download clicks 404.
 *
 * `repo` is the one the tag's feed reads — a dev channel's is not its source's own.
 * LOCAL: `macSelfUpdateSource` reads that source's per-slice self-update manifest (JSON, which
 * the YAML parser accepts) and its signature instead of `latest-mac.yml`.
 */
export async function probeReleaseManifest(
  tag: string,
  repo: string = PRIMARY_RELEASE_SOURCE.repo,
  assetProbes: AssetProbeBudget = new AssetProbeBudget(),
  macSelfUpdateSource: ReleaseSource | null = null,
  signal?: AbortSignal,
  platformManifestName: string = getPlatformManifestName()
): Promise<ReleaseManifestProbe> {
  const status = (
    readiness: ReleaseReadiness,
    version: string | null = null,
    daemonProtocolVersion: number | null = null
  ): ReleaseManifestProbe => ({ readiness, version, daemonProtocolVersion })
  if (signal?.aborted) {
    return status('unavailable')
  }
  try {
    const manifestName = macSelfUpdateSource
      ? getMacSelfUpdateManifestName(macSelfUpdateSource, process.arch)
      : platformManifestName
    const manifestUrl = `${getReleaseDownloadUrlForRepo(repo, tag)}/${manifestName}`
    const fetchSignal = signal
      ? AbortSignal.any([AbortSignal.timeout(FETCH_TIMEOUT_MS), signal])
      : AbortSignal.timeout(FETCH_TIMEOUT_MS)
    const res = await getMainHttpClient().fetch(manifestUrl, { signal: fetchSignal })
    if (res.status === 404) {
      return status('not-ready')
    }
    if (!res.ok) {
      return status('unavailable')
    }
    let manifestText: string
    try {
      // Why a cap: the release serves whatever was uploaded, and a manifest is read before anything
      // is verified, so an oversized one is cut off as unreadable rather than buffered whole.
      manifestText = await readFetchResponseTextWithinLimit(res, MAC_SELF_UPDATE_MAX_MANIFEST_BYTES)
    } catch (error) {
      if (error instanceof FetchResponseBodyTooLargeError) {
        return status('not-ready')
      }
      throw error
    }
    let parsed: ParsedManifest | null
    try {
      parsed = parse(manifestText, { maxAliasCount: 0, logLevel: 'silent' })
    } catch {
      return status('not-ready')
    }
    const version = getManifestVersion(parsed)
    const assetNames = getManifestAssetNames(parsed)
    if (assetNames.length === 0) {
      return status('not-ready', version)
    }
    if (macSelfUpdateSource) {
      // Why only the fixed names: nothing in this manifest is verified yet, so the probe requests
      // the slice's own zip and signature under the release and nothing the manifest points at;
      // a manifest naming any other file is a publishing error the installer refuses.
      if (assetNames.length !== 1 || assetNames[0] !== getMacSelfUpdateZipName(process.arch)) {
        return status('not-ready', version)
      }
      assetNames.push(getMacSelfUpdateSignatureName(manifestName))
    }
    const assetResults = await Promise.all(
      assetNames.map((assetName) =>
        assetProbes.run(() => getReleaseAssetReadiness(repo, tag, assetName, false, signal))
      )
    )
    const readiness = assetResults.includes('not-ready')
      ? 'not-ready'
      : assetResults.includes('unavailable')
        ? 'unavailable'
        : 'ready'
    const daemonProtocolVersion = readManifestDaemonProtocolVersion(parsed)
    return status(readiness, version, daemonProtocolVersion)
  } catch {
    return status('unavailable')
  }
}
