import { app } from 'electron'
import { runProcess } from '@orca/process-host'
import { ORCA_APP_ID } from '../../../shared/remote-runtime/orcad-distribution/local-build-compatibility'
import { readMacSelfUpdatePublicKey } from '../../../shared/updater/mac-self-update-public-key'
import {
  getMacSelfUpdateManifestName,
  getMacSelfUpdateSignatureName,
  getMacSelfUpdateZipName
} from '../../../shared/updater/mac-self-update-assets'
import { isSwapLabsBuild, isSwapLabsVersion } from '../../../shared/updater/swaplabs-release'
import { getMainHttpClient } from '../../network/http-client'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { hasServeUpdateSupervisor } from '../serve-update-handoff'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import type { UpdateEngine } from '../update-engine'
import {
  hashDesignatedRequirement,
  isIdentityBoundDesignatedRequirement,
  readDesignatedRequirement
} from './mac-self-update-bundle'
import { MacSelfUpdateEngine, type RunningBundleSignature } from './mac-self-update-engine'
import { MacSelfUpdateError } from './mac-self-update-failure'
import { createMacSelfUpdatePublicKey } from './mac-self-update-manifest'
import { resolveMacSelfUpdatePaths, type MacSelfUpdatePaths } from './mac-self-update-paths'

export type MacSelfUpdateSupport =
  | { supported: true; publicKey: string }
  | {
      supported: false
      reason: 'platform' | 'unpackaged' | 'supervised-serve' | 'no-public-key' | 'not-swaplabs'
    }

let supervisedServeRecorded = false

/**
 * The conditions that can be known without touching the disk (plan §13.2): macOS, a packaged
 * SwapLabs build not hosting a supervised `orca serve`, and a compiled-in
 * verification key. Whether the running bundle is signed with a stable identity is checked
 * lazily by `readRunningBundleSignature`.
 *
 * Why not under a supervisor: the helper's swap, relaunch and health watch are written for the
 * desktop app (a window is the health signal), and the supervisor restarts a serve from the
 * bundle on its own terms. Such a host keeps the manual update path electron-updater gives a
 * fork build; supervised serve support is a possible follow-up.
 */
export function getMacSelfUpdateSupport(): MacSelfUpdateSupport {
  if (process.platform !== 'darwin') {
    return { supported: false, reason: 'platform' }
  }
  if (!app.isPackaged) {
    return { supported: false, reason: 'unpackaged' }
  }
  const publicKey = readMacSelfUpdatePublicKey()
  if (publicKey === null) {
    return { supported: false, reason: 'no-public-key' }
  }
  if (!isSwapLabsVersion(app.getVersion())) {
    return { supported: false, reason: 'not-swaplabs' }
  }
  // Last, so the diagnostic names a build the installer would otherwise have acted for.
  if (hasServeUpdateSupervisor()) {
    if (!supervisedServeRecorded) {
      supervisedServeRecorded = true
      recordUpdaterLifecycle(
        'mac_self_update_inactive',
        { reason: 'supervised-serve' },
        { message: 'Orca hosts a supervised serve; its macOS updates install by hand' }
      )
    }
    return { supported: false, reason: 'supervised-serve' }
  }
  return { supported: true, publicKey }
}

/** The manifest that says whether a release is installable by this engine, or null when electron-updater's decides. */
export function macSelfUpdateReleaseManifest(): string | null {
  // Why the version first: a build that is not the fork's never consults this installer.
  return isSwapLabsBuild() && getMacSelfUpdateSupport().supported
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

export function resolveRunningMacSelfUpdatePaths(): MacSelfUpdatePaths {
  return resolveMacSelfUpdatePaths({
    executablePath: app.getPath('exe'),
    userDataPath: getCanonicalUserDataPath()
  })
}

let runningBundleSignature: Promise<RunningBundleSignature> | null = null

/**
 * Reads the running bundle's designated requirement once. An ad-hoc (cdhash-bound) or
 * unreadable signature means no later build can ever satisfy it, so the installer refuses
 * up front rather than after a download.
 */
export function readRunningBundleSignature(): Promise<RunningBundleSignature> {
  runningBundleSignature ??= (async () => {
    const appPath = resolveRunningMacSelfUpdatePaths().appPath
    const requirement = await readDesignatedRequirement(appPath, runProcess)
    if (!isIdentityBoundDesignatedRequirement(requirement)) {
      throw new MacSelfUpdateError(
        'running-bundle-unsigned',
        'This Orca build is not signed with a stable identity, so it cannot update itself in place. Download the update from the release page and install it by hand.',
        { retryable: false }
      )
    }
    return { designatedRequirementSha256: hashDesignatedRequirement(requirement) }
  })()
  // Why not cached forever: a transient codesign failure must not disable updates for the session.
  runningBundleSignature.catch(() => {
    runningBundleSignature = null
  })
  return runningBundleSignature
}

/**
 * The engine the updater drives instead of electron-updater when the static conditions hold.
 * Built here, not in the engine, so the engine takes only injected dependencies.
 */
export function createMacSelfUpdateEngineIfSupported(): UpdateEngine | null {
  const support = getMacSelfUpdateSupport()
  if (!support.supported) {
    return null
  }
  recordUpdaterLifecycle('mac_self_update_engine_selected')
  return new MacSelfUpdateEngine({
    publicKey: createMacSelfUpdatePublicKey(support.publicKey),
    arch: process.arch,
    bundleId: ORCA_APP_ID,
    paths: resolveRunningMacSelfUpdatePaths(),
    getCurrentVersion: () => app.getVersion(),
    readRunningBundleSignature,
    fetchAsset: (url, init) => getMainHttpClient().fetch(url, init),
    run: runProcess,
    requestQuit: () => app.quit(),
    getPid: () => process.pid
  })
}
