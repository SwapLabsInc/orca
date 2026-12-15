import type { ReleaseSource } from '../../../shared/updater/release-sources'
import { describeRefusedPinnedManifest } from '../updater-build-selection-refusals'
import type { getGenericUpdateFeedOptions } from '../updater-generic-feed-options'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import {
  verifyReleaseTagManifest,
  type ReleaseTagManifestVerdict,
  type ReleaseTagTarget
} from './updater-prerelease-feed'

/**
 * LOCAL: reads the manifest the pinned feed will install from. The picker's version came from a
 * title, and a tag's manifest is whatever was uploaded under it; only the manifest says what
 * electron-updater would install. The target names the repo the pin reads, which for a dev channel
 * is not its source's own.
 */
export function readPinnedManifest(
  target: ReleaseTagTarget,
  source: ReleaseSource,
  feed: ReturnType<typeof getGenericUpdateFeedOptions>
): Promise<ReleaseTagManifestVerdict> {
  return process.platform === 'win32'
    ? verifyReleaseTagManifest(target, source, `${feed.channel ?? 'latest'}.yml`)
    : verifyReleaseTagManifest(target, source)
}

/** Records and throws the refusal of a pinned tag whose manifest does not install the advertised build. */
export function assertPinnedManifestReady(
  verdict: ReleaseTagManifestVerdict,
  { tag, version }: ReleaseTagTarget,
  source: ReleaseSource
): void {
  if (verdict.kind === 'ready') {
    return
  }
  recordUpdaterLifecycle(
    'pinned_build_refused',
    {
      source: source.id,
      tag,
      version,
      verdict: verdict.kind,
      ...(verdict.kind === 'mismatch' ? { manifestVersion: verdict.manifestVersion } : {})
    },
    { level: 'warn' }
  )
  throw new Error(describeRefusedPinnedManifest(verdict, tag, version, source))
}
