import { app } from 'electron'
import { loadElectronAutoUpdater } from '../electron-updater-loader'
import { createMacSelfUpdateEngineIfSupported } from '../mac-self-update/mac-self-update-activation'
import type { UpdateEngine } from '../update-engine'
import { statusesEqual } from '../releases/updater-fallback'
import type { UpdateCheckOptions, UpdateStatus } from '../../../shared/updater/update-status-types'
import {
  getVersionReleaseSource,
  isMultiSourceBuild,
  type ReleaseSourceId
} from '../../../shared/updater/release-sources'
import type { AutomaticUpdateMode } from '../../../shared/updater/automatic-update-mode'
import { isTeamUpdatesDisabled, requiredMinimumVersion } from '../releases/updater-release-policy'
import { UpdaterState as BaseUpdaterState } from './updater-state'
import { isMacInstallerReady } from '../mac-install/updater-mac-install'

type ErrorUpdateStatus = Extract<UpdateStatus, { state: 'error' }>

export abstract class UpdaterStatus extends BaseUpdaterState {
  protected isTeamUpdatesDisabled(): boolean {
    return isTeamUpdatesDisabled(this.getTeamUpdatePolicy?.(), app.getVersion())
  }

  protected getEffectiveAutomaticUpdateMode(): AutomaticUpdateMode {
    const team = this.getTeamUpdatePolicy?.()
    const currentVersion = app.getVersion()
    if (isTeamUpdatesDisabled(team, currentVersion)) {
      return 'off'
    }
    const localMode =
      this.getAutomaticUpdateMode?.() ?? (this.getAutomaticUpdates?.() ? 'auto' : 'notify')
    if (
      localMode === 'off' &&
      (team?.forceUpdates === true || requiredMinimumVersion(team, currentVersion) !== undefined)
    ) {
      return 'notify'
    }
    return localMode
  }

  protected areBackgroundUpdateChecksEnabled(): boolean {
    return this.getEffectiveAutomaticUpdateMode() !== 'off'
  }

  protected isAutomaticDownloadAndInstallEnabled(): boolean {
    return this.getEffectiveAutomaticUpdateMode() === 'auto'
  }

  protected clearAutomaticUpdateTimers(): void {
    if (this.autoUpdateCheckTimer) {
      clearTimeout(this.autoUpdateCheckTimer)
      this.autoUpdateCheckTimer = null
    }
    if (this.nudgeCheckTimer) {
      clearTimeout(this.nudgeCheckTimer)
      this.nudgeCheckTimer = null
    }
  }
  protected getAutoUpdater(): UpdateEngine {
    if (!this.autoUpdater) {
      // Why decided once: the conditions are fixed for the process, and the handlers bind to one engine.
      this.autoUpdater = createMacSelfUpdateEngineIfSupported() ?? loadElectronAutoUpdater()
    }
    return this.autoUpdater
  }

  protected clearAvailableUpdateContext(): void {
    this.availableVersion = null
    this.availableReleaseUrl = null
    this.automaticDownloadOfferVersion = null
    this.automaticDownloadVersion = null
  }

  protected closeLocalBuildFeed(): void {
    const feed = this.activeLocalBuildFeed
    this.activeLocalBuildFeed = null
    if (feed) {
      void feed.close()
    }
  }

  /**
   * The source the running build was published from, derived from its version. Null when no
   * configured source owns it: the wire then says nothing rather than "upstream", and the
   * manual-install gate treats it as different from every target.
   */
  protected getRunningReleaseSource(): ReleaseSourceId | null {
    return getVersionReleaseSource(app.getVersion())
  }

  /**
   * The source a status refers to, or null when the wire should say nothing:
   * single-source builds never set it, and a routine result only carries it on
   * the states a card acts on, so absence always means "the running source".
   */
  protected getStatusReleaseSource(state: UpdateStatus['state']): ReleaseSourceId | null {
    // Why the local exclusion: a local build is no source's release, and stamping the running
    // source on it would let a source button claim the offer as its own.
    if (!isMultiSourceBuild() || this.activeUpdateSource === 'local') {
      return null
    }
    const running = this.getRunningReleaseSource()
    const active = this.activeReleaseSource ?? running
    if (active !== running) {
      return active
    }
    return state === 'available' ||
      state === 'downloading' ||
      state === 'downloaded' ||
      state === 'error'
      ? active
      : null
  }

  protected restoreReleaseUpdateSource(): void {
    this.closeLocalBuildFeed()
    this.activeUpdateSource = 'release'
    this.isPinnedBuildActive = false
    this.activeReleaseSource = null
    this.pinnedAutoDownloadPending = false
    if (this.autoUpdater) {
      this.autoUpdater.allowDowngrade = false
      this.autoUpdater.disableDifferentialDownload = false
      // Pinned jumps enable prereleases; restore the routine channel or future checks silently opt into RC.
      this.autoUpdater.allowPrerelease = this.includePrereleaseActive
    }
  }

  protected sendLocalBuildErrorAndRestore(message: string, userInitiated?: boolean): void {
    this.clearAvailableUpdateContext()
    if (
      this.currentStatus.state !== 'error' ||
      this.currentStatus.message !== message ||
      this.currentStatus.userInitiated !== userInitiated ||
      this.currentStatus.source !== 'local'
    ) {
      this.sendStatus({ state: 'error', message, userInitiated, source: 'local' })
    }
    this.restoreReleaseUpdateSource()
  }

  protected clearPrereleaseFallbackContext(): void {
    this.pendingPrereleaseFallback = null
  }

  protected clearPendingUpdateNudge(): void {
    this.activeUpdateNudgeId = null
    this.awaitingNudgeCheckOutcome = false
    this._setPendingUpdateNudgeId?.(null)
  }

  protected deferPendingUpdateNudgeUntilRetry(): void {
    this.activeUpdateNudgeId = null
    this.awaitingNudgeCheckOutcome = false
  }

  protected clearPublishingWindowLastGoodCheck(): void {
    this.publishingWindowLastGoodCheck = null
  }

  protected getPublishingWindowLastGoodCheck(): { lastGoodTag: string } | null {
    return this.publishingWindowLastGoodCheck
  }

  protected getPersistedPendingUpdateNudgeId(): string | null {
    return this._getPendingUpdateNudgeId?.() ?? null
  }

  protected decorateStatusWithActiveNudge(status: UpdateStatus): UpdateStatus {
    // Attach campaign IDs only to actionable/error states whose dismissal acknowledges them.
    if (!this.activeUpdateNudgeId) {
      return status
    }
    if (
      status.state === 'idle' ||
      status.state === 'checking' ||
      status.state === 'not-available'
    ) {
      return status
    }
    return { ...status, activeNudgeId: this.activeUpdateNudgeId }
  }

  private decorateStatusWithDelayedUpdate(status: UpdateStatus): UpdateStatus {
    if (status.state !== 'not-available' || !this.delayedUpdate || status.delayedUpdate) {
      return status
    }
    return { ...status, delayedUpdate: this.delayedUpdate }
  }

  protected canInstallOnNormalQuit(version: string): boolean {
    return (
      process.platform === 'darwin' &&
      this.updateInstallMode === 'interactive' &&
      this.autoUpdater?.autoInstallOnAppQuit === true &&
      // LOCAL: a staged-bundle engine installs only on its own restart, never on a plain quit.
      this.autoUpdater.installerReadinessSource !== 'staged-bundle' &&
      this.availableVersion === version &&
      isMacInstallerReady(version)
    )
  }

  /** `force` re-delivers a status the renderer must not miss even when it repeats the current one. */
  protected sendStatus(status: UpdateStatus, options?: { force?: boolean }): void {
    const pendingUserInitiatedCheckOptions = this.pendingUserInitiatedCheckAfterInFlight
    const shouldLaunchPendingUserInitiatedCheck =
      pendingUserInitiatedCheckOptions !== null &&
      (status.state === 'idle' ||
        status.state === 'not-available' ||
        status.state === 'available' ||
        status.state === 'error')
    const shouldPreserveNudgeForPublishingWindow =
      this.publishingWindowLastGoodCheck !== null &&
      (status.state === 'idle' ||
        status.state === 'not-available' ||
        status.state === 'available' ||
        status.state === 'error')
    if (this.awaitingNudgeCheckOutcome) {
      if (status.state === 'available') {
        if (shouldPreserveNudgeForPublishingWindow) {
          // Dismissing a temporary last-good update must not consume the newest-release campaign.
          this.deferPendingUpdateNudgeUntilRetry()
        } else {
          this.awaitingNudgeCheckOutcome = false
        }
      } else if (
        status.state === 'idle' ||
        status.state === 'not-available' ||
        status.state === 'error'
      ) {
        if (shouldPreserveNudgeForPublishingWindow) {
          // Last-good not-available may precede the newest campaign release finishing publication.
          this.deferPendingUpdateNudgeUntilRetry()
        } else {
          // A no-update result consumes the campaign so up-to-date users are not nudged every poll.
          if (this.activeUpdateNudgeId) {
            this._setDismissedUpdateNudgeId?.(this.activeUpdateNudgeId)
          }
          this.clearPendingUpdateNudge()
        }
      }
    }

    const preparedStatus: UpdateStatus =
      status.state === 'downloaded' && this.canInstallOnNormalQuit(status.version)
        ? { ...status, installOnQuit: true }
        : status
    const releaseSource = status.releaseSource ?? this.getStatusReleaseSource(status.state)
    const sourcedStatus: UpdateStatus = {
      ...(this.activeUpdateSource === 'release'
        ? this.decorateStatusWithDelayedUpdate(preparedStatus)
        : { ...preparedStatus, source: this.activeUpdateSource }),
      ...(releaseSource ? { releaseSource } : {})
    }
    const decoratedStatus = this.decorateStatusWithActiveNudge(
      this.automaticDownloadVersion !== null &&
        'version' in sourcedStatus &&
        sourcedStatus.version === this.automaticDownloadVersion
        ? { ...sourcedStatus, automaticDownload: true }
        : sourcedStatus
    )

    if (this.isUpdateCheckResultState(status.state)) {
      this.finishActiveUpdateCheckAttempt()
    }

    if (
      status.state === 'idle' ||
      status.state === 'not-available' ||
      status.state === 'available' ||
      status.state === 'error'
    ) {
      this.clearPublishingWindowLastGoodCheck()
    }

    // Release the duplicate guard after the download-start transition.
    if (
      decoratedStatus.state === 'downloading' ||
      decoratedStatus.state === 'error' ||
      decoratedStatus.state === 'idle'
    ) {
      this.downloadInFlight = false
    }
    if (shouldLaunchPendingUserInitiatedCheck) {
      // Deliver forced status before a queued check starts the next cycle.
      if (options?.force) {
        this.currentStatus = decoratedStatus
        this.sendToMainWindow('updater:status', decoratedStatus)
      }
      this.launchPendingUserInitiatedCheckAfterInFlight(pendingUserInitiatedCheckOptions)
      return
    }
    if (!options?.force && statusesEqual(this.currentStatus, decoratedStatus)) {
      return
    }
    this.currentStatus = decoratedStatus
    this.sendToMainWindow('updater:status', decoratedStatus)
    this.startPinnedAutoDownloadIfRequested(decoratedStatus)
  }

  /**
   * A cross-source install asked to download as soon as its pinned check found the
   * build. Left pending while the selection is still in progress, since
   * downloadUpdate() refuses to run then; the selection's finally block retries.
   */
  protected startPinnedAutoDownloadIfRequested(status: UpdateStatus): void {
    if (
      status.state !== 'available' ||
      !this.pinnedAutoDownloadPending ||
      this.pinnedBuildSelectionInProgress
    ) {
      return
    }
    this.pinnedAutoDownloadPending = false
    if (this.isPinnedBuildActive) {
      this.downloadUpdate()
    }
  }

  protected abstract finishActiveUpdateCheckAttempt(): void
  protected abstract isUpdateCheckResultState(state: UpdateStatus['state']): boolean
  protected abstract launchPendingUserInitiatedCheckAfterInFlight(options: UpdateCheckOptions): void
  protected abstract checkForUpdatesFromMenu(options?: UpdateCheckOptions): void
  protected abstract downloadUpdate(): void
  /** LOCAL: whether an error repeats the current one in its source and card presentation too. */
  protected abstract repeatsErrorFields(current: ErrorUpdateStatus): boolean
}
