import {
  findInstallerAssetName,
  hasInstallableArtifactForPlatform,
  type ReleaseChannel
} from '../../../shared/updater/release-channel'
import { getMacSelfUpdateAssetNames } from '../../../shared/updater/mac-self-update-assets'
import type { ReleaseSource } from '../../../shared/updater/release-sources'
import { getMacSelfUpdateInstallerSourceFor } from '../mac-self-update/mac-self-update-activation'

/**
 * LOCAL: on a build Orca's own installer updates, a release is installable once this slice's zip,
 * signed manifest and signature are all attached: the installer fetches each and nothing else, so
 * a release caught between uploads (or carrying only a DMG or a stray `latest-mac.yml`) would
 * fail on selection. A non-primary source's macOS release the installer does not apply to (a
 * build that can only install by hand, or another source's release) is installed by hand from
 * its DMG, and it publishes no `latest-mac.yml` that the platform rule could read. Everywhere
 * else the platform's electron-updater manifest decides.
 *
 * Upstream's paired-server lookups go around the fork's rules: `requiredAsset` alone decides when
 * it is named, and a listing without an arch is another platform's, which has no running slice.
 */
export function hasInstallableArtifact(
  assetNames: readonly string[],
  platform: NodeJS.Platform,
  arch: NodeJS.Architecture | undefined,
  source: ReleaseSource,
  macSelfUpdateSource: ReleaseSource | null,
  requiredAsset?: string,
  channel?: ReleaseChannel
): boolean {
  if (requiredAsset) {
    return assetNames.includes(requiredAsset)
  }
  if (arch === undefined) {
    return hasInstallableArtifactForPlatform(platform, assetNames, undefined, channel)
  }
  if (macSelfUpdateSource !== null) {
    return getMacSelfUpdateAssetNames(macSelfUpdateSource, arch).every((name) =>
      assetNames.includes(name)
    )
  }
  if (platform === 'darwin' && source.prereleaseIdentifier !== null) {
    return findInstallerAssetName(platform, assetNames, arch) !== null
  }
  return hasInstallableArtifactForPlatform(platform, assetNames, arch, channel)
}

/** LOCAL: the release source a listing reads, and the installer source that decides what is installable. */
export type ReleaseListingScope = {
  source: ReleaseSource
  arch: NodeJS.Architecture | undefined
  installerSource: ReleaseSource | null
  requiredAsset?: string
}

export async function resolveReleaseListingScope(
  source: ReleaseSource,
  arch: NodeJS.Architecture | undefined,
  macSelfUpdateSource?: ReleaseSource | null
): Promise<ReleaseListingScope> {
  const installerSource =
    macSelfUpdateSource === undefined
      ? await getMacSelfUpdateInstallerSourceFor(source)
      : macSelfUpdateSource
  return { source, arch, installerSource }
}
