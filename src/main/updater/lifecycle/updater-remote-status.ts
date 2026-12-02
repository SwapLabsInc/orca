import { app } from 'electron'
import { translateMain } from '../../i18n/main-i18n'
import { normalizeTagToVersion } from '../../../shared/updater/release-channel'
import type { UpdateCheckOptions, UpdateStatus } from '../../../shared/updater/update-status-types'
import type {
  RemoteServerUpdateInstallOptions,
  RemoteServerUpdateInstallResult,
  RemoteServerUpdaterSnapshot,
  RemoteServerUpdateSupport
} from '../../../shared/remote-runtime/host-catalog/remote-server-update'
import { isMultiSourceBuild } from '../../../shared/updater/release-sources'
import { hasServeUpdateSupervisor } from '../serve-update-handoff'
import { getLinuxPackageType } from '../linux-package/linux-update-package-type'
import { UpdaterNudge } from '../nudges/updater-nudge'
import type { UpdateInstallMode, UpdateInstallTrigger } from './updater-state'
import { readServerUpdateHelpUrlEnv } from '../server-update-help-url-env'

export abstract class UpdaterRemoteStatus extends UpdaterNudge {
  // Why a field: read once at startup, so a bad value warns once rather than on every status poll.
  private readonly serverUpdateHelpUrl = readServerUpdateHelpUrlEnv()

  protected getUpdateStatus(): UpdateStatus {
    return this.currentStatus
  }

  protected getRemoteServerUpdateSupport(): RemoteServerUpdateSupport {
    if (!app.isPackaged) {
      return {
        installMode: this.updateInstallMode,
        automatic: false,
        reason: 'unpackaged-build'
      }
    }
    if (!this.autoUpdaterInitialized) {
      return {
        installMode: this.updateInstallMode,
        automatic: false,
        reason: 'updater-unavailable'
      }
    }
    const linuxPackageType = getLinuxPackageType()
    if (
      this.updateInstallMode === 'unsupported-headless-serve' ||
      linuxPackageType === 'deb' ||
      linuxPackageType === 'rpm' ||
      linuxPackageType === 'unusable'
    ) {
      return {
        installMode: this.updateInstallMode,
        automatic: false,
        reason: 'manual-service-update-required',
        // Why spread: an unset variable leaves the key off the wire, not present as undefined.
        ...(this.serverUpdateHelpUrl ? { helpUrl: this.serverUpdateHelpUrl } : {})
      }
    }
    return { installMode: this.updateInstallMode, automatic: true, reason: 'available' }
  }

  protected getRemoteServerUpdaterSnapshot(runtimeId: string): RemoteServerUpdaterSnapshot {
    // Why only multi-source builds: a single-source host's wire stays byte-identical to today's.
    // An unrecognised version stays absent too, so a client places it by its own rules.
    const releaseSource = isMultiSourceBuild() ? this.getRunningReleaseSource() : null
    return {
      appVersion: app.getVersion(),
      runtimeId,
      support: this.getRemoteServerUpdateSupport(),
      status: this.getUpdateStatus(),
      ...(releaseSource ? { releaseSource } : {}),
      // LOCAL: a pinned tag names a primary-source release, and a multi-source host never leaves its source.
      ...(isMultiSourceBuild() ? {} : { pinnedVersionSupported: true as const })
    }
  }

  protected assertRemoteServerUpdateAvailable(): void {
    if (!this.getRemoteServerUpdateSupport().automatic) {
      throw new Error('remote_update_manual_required')
    }
  }

  protected checkForRemoteServerUpdate(
    runtimeId: string,
    options?: UpdateCheckOptions
  ): RemoteServerUpdaterSnapshot {
    this.assertRemoteServerUpdateAvailable()
    if (options?.targetTag?.trim() && isMultiSourceBuild()) {
      throw new Error('remote_update_manual_required')
    }
    this.assertRemoteUpdaterIdle()
    this.checkForUpdatesFromMenu(options)
    const snapshot = this.getRemoteServerUpdaterSnapshot(runtimeId)
    const targetTag = options?.targetTag?.trim()
    return targetTag ? { ...snapshot, pinnedVersion: normalizeTagToVersion(targetTag) } : snapshot
  }

  protected downloadRemoteServerUpdate(runtimeId: string): RemoteServerUpdaterSnapshot {
    this.assertRemoteServerUpdateAvailable()
    this.assertRemoteUpdaterIdle()
    if (this.currentStatus.state !== 'available') {
      throw new Error('remote_update_not_available')
    }
    this.downloadUpdate()
    return this.getRemoteServerUpdaterSnapshot(runtimeId)
  }

  protected installRemoteServerUpdate(
    runtimeId: string,
    options?: RemoteServerUpdateInstallOptions
  ): RemoteServerUpdateInstallResult {
    this.assertRemoteServerUpdateAvailable()
    this.assertRemoteUpdaterIdle()
    if (this.currentStatus.state !== 'downloaded') {
      throw new Error('remote_update_not_downloaded')
    }
    const targetVersion = this.currentStatus.version
    const pendingVersion = this.getPendingInstallVersion()
    if (options?.expectedVersion !== undefined) {
      const expectedVersion = options.expectedVersion.trim()
      if (
        !expectedVersion ||
        targetVersion !== expectedVersion ||
        pendingVersion !== expectedVersion
      ) {
        throw new Error('remote_update_version_mismatch')
      }
    }
    if (this.holdUpdateForTeamPolicy(targetVersion)) {
      throw new Error('remote_update_not_available')
    }
    const result: RemoteServerUpdateInstallResult = {
      accepted: true,
      fromVersion: app.getVersion(),
      targetVersion,
      runtimeId
    }
    // No local window asked, so main must back up editors and save state before the restart.
    this.quitAndInstall('remote')
    return result
  }

  private assertRemoteUpdaterIdle(): void {
    if (
      this.localBuildSelectionInProgress ||
      this.pinnedBuildSelectionInProgress ||
      this.macInstallerStagingVersion !== null ||
      this.currentStatus.state === 'downloading' ||
      this.pendingQuitAndInstallTimer ||
      this.quitAndInstallInProgress
    ) {
      throw new Error(
        translateMain(
          'updates.remoteUpdateBusy',
          'This server is already updating. Check again once it finishes.'
        )
      )
    }
  }

  protected resolveUpdateInstallMode(isServeMode: boolean): UpdateInstallMode {
    if (!isServeMode) {
      return 'interactive'
    }
    return hasServeUpdateSupervisor() ? 'supervised-headless-serve' : 'unsupported-headless-serve'
  }

  protected abstract downloadUpdate(): void
  protected abstract quitAndInstall(trigger: UpdateInstallTrigger): void
}
