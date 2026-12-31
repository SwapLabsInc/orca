import {
  getMacSelfUpdateManifestName,
  getMacSelfUpdateSignatureName,
  getMacSelfUpdateZipName
} from '#shared/updater/mac-self-update-assets'
import { isSwapLabsBuild } from '#shared/updater/swaplabs-release'

// The desktop updater sets this. Hosts without Electron probe releases too, but install none here.
let isInstallerActive = (): boolean => false

export function setMacSelfUpdateInstallerCheck(check: () => boolean): void {
  isInstallerActive = check
}

/** The manifest that says whether a release is installable by this engine, or null when electron-updater's decides. */
export function macSelfUpdateReleaseManifest(): string | null {
  // Why the version first: a build that is not the fork's never consults this installer.
  return isSwapLabsBuild() && isInstallerActive()
    ? getMacSelfUpdateManifestName(process.arch)
    : null
}

/**
 * The assets a release needs beside that manifest. Why only fixed names: nothing in it is verified
 * yet, so a manifest naming any other zip is a publishing error and makes the release not ready.
 */
export function macSelfUpdateReleaseAssets(manifest: object | null): string[] | null {
  const manifestName = macSelfUpdateReleaseManifest()
  if (manifestName === null) {
    return null
  }
  const zipName = getMacSelfUpdateZipName(process.arch)
  return manifest && 'file' in manifest && manifest.file === zipName
    ? [zipName, getMacSelfUpdateSignatureName(manifestName)]
    : []
}
