import { app } from 'electron'
import {
  getReleaseRepoForChannel,
  getVersionChannel,
  hasDedicatedReleaseRepo,
  isChannelSupportedOnPlatform,
  RELEASE_CHANNEL_LABELS,
  type ReleaseBuild,
  type ReleaseChannel
} from '../../../shared/updater/release-channel'
import { requiresManualInstall } from '../../../shared/updater/manual-install-requirement'
import {
  getReleaseSource,
  getReleaseSourceOrPrimary,
  PRIMARY_RELEASE_SOURCE,
  type ReleaseSource
} from '../../../shared/updater/release-sources'
import type { ReleaseSourceStatus } from '../../../shared/updater/update-status-types'
import { compareVersions } from './updater-fallback'
import {
  predatesSqliteProfileStorage,
  PROFILE_STATE_LATEST_JSON_ROLLBACK_COMMAND
} from '../../../shared/updater/profile-state-build-compatibility'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { assertPinnedManifestReady, readPinnedManifest } from './updater-pinned-manifest'
import { listReleaseBuilds, resolveTargetBuild } from './updater-release-builds'
import { ReleaseBuildListCache, type ReleaseBuildListOptions } from './updater-release-build-cache'
import { getReleaseTagPageUrl } from '../../updater-release-urls'
import {
  getMacSelfUpdateSupport,
  isMacSelfUpdateActive
} from '../mac-self-update/mac-self-update-activation'
import { readUpdateErrorPresentation } from '../mac-self-update/mac-self-update-failure'
import {
  describeRefusedCrossSourceJump,
  describeRefusedLocalBuildSwitch
} from '../updater-build-selection-refusals'
import { UpdaterMenuChecks, type PinnedBuildTarget } from '../lifecycle/updater-menu-checks'
import { listReleaseSourceStatuses } from '../updater-release-sources'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import { UpdaterCodedError, updaterErrorMessage } from '../lifecycle/updater-coded-error'
import { getGenericUpdateFeedOptions } from '../updater-generic-feed-options'
import { getPlatformManifestName, requestReleaseHead } from './updater-release-readiness'

function profileStateRollbackError(targetVersion: string): UpdaterCodedError | null {
  return predatesSqliteProfileStorage(app.getVersion(), targetVersion)
    ? new UpdaterCodedError('profileStateRollbackRequired', {
        command: PROFILE_STATE_LATEST_JSON_ROLLBACK_COMMAND
      })
    : null
}

export abstract class UpdaterBuildSelection extends UpdaterMenuChecks {
  private readonly releaseBuildCache = new ReleaseBuildListCache((channel, sourceId) =>
    listReleaseBuilds(channel, process.platform, getReleaseSourceOrPrimary(sourceId), process.arch)
  )

  protected async checkForLocalBuildFromMenu(): Promise<void> {
    if (process.platform !== 'darwin') {
      this.sendLocalBuildErrorAndRestore(
        'Local build switching is currently available only on macOS.',
        true
      )
      return
    }
    if (this.currentStatus.state === 'checking' || this.currentStatus.state === 'downloading') {
      return
    }
    if (this.localBuildSelectionInProgress) {
      return
    }
    // Why after the in-flight guards: the refusal restores the release feed, which must not
    // unwind a check or download that is still running.
    if (this.getAutoUpdater().installerReadinessSource === 'staged-bundle') {
      const runningSource = this.getRunningReleaseSource()
      this.sendLocalBuildErrorAndRestore(
        describeRefusedLocalBuildSwitch(runningSource ? getReleaseSource(runningSource) : null),
        true
      )
      return
    }
    this.localBuildSelectionInProgress = true
    try {
      const [{ chooseLocalBuild }, { startLocalBuildFeed }] = await Promise.all([
        import('../../local-builds/local-build-switch'),
        import('../../local-builds/local-build-feed-server')
      ])
      const candidate = await chooseLocalBuild(this.getMainWindow)
      if (!candidate) {
        return
      }
      const compatibilityError = profileStateRollbackError(candidate.version)
      if (compatibilityError) {
        await candidate.close()
        throw compatibilityError
      }
      this.closeLocalBuildFeed()
      const feed = await startLocalBuildFeed(candidate)
      this.activeLocalBuildFeed = feed
      this.activeUpdateSource = 'local'
      this.clearPrereleaseFallbackContext()
      this.clearPublishingWindowLastGoodCheck()
      this.clearAvailableUpdateContext()
      this.delayedUpdate = null
      this.activeUpdateNudgeId = null
      this.userInitiatedCheck = true
      this.sendStatus({ state: 'checking', userInitiated: true })

      const updater = this.getAutoUpdater()
      updater.allowDowngrade = true
      updater.disableDifferentialDownload = true
      updater.setFeedURL(getGenericUpdateFeedOptions(feed.url))
      const attemptId = this.beginUpdateCheckAttempt()
      this.markUpdateCheckLaunched(attemptId)
      await updater.checkForUpdates()
      this.handleSettledUpdateCheckPromise(attemptId)
    } catch (error) {
      this.userInitiatedCheck = false
      this.sendLocalBuildErrorAndRestore(updaterErrorMessage(error), true)
    } finally {
      this.localBuildSelectionInProgress = false
    }
  }

  protected async listAvailableReleaseBuilds(
    channel: ReleaseChannel,
    options?: ReleaseBuildListOptions
  ): Promise<ReleaseBuild[]> {
    return this.releaseBuildCache.list(channel, options)
  }

  /** Every configured source with its newest stable build, read through the shared list cache. */
  async listReleaseSources(
    options?: Pick<ReleaseBuildListOptions, 'force'>
  ): Promise<ReleaseSourceStatus[]> {
    return listReleaseSourceStatuses(
      (source, force) => this.releaseBuildCache.list('stable', { force, source: source.id }),
      options?.force === true,
      await isMacSelfUpdateActive()
    )
  }

  /**
   * Why the pinned build refuses before pinning: electron-updater would otherwise take the jump all
   * the way to a download and fail it with a raw signature error. Each refusal names where to get
   * the build by hand — run once, in-app updates work from there on.
   */
  private refusePinnedBuild(target: PinnedBuildTarget, source: ReleaseSource): void {
    const repo = getReleaseRepoForChannel(target.channel, source.id)
    recordUpdaterLifecycle('cross_source_install_refused', {
      from: this.getRunningReleaseSource(),
      to: source.id,
      tag: target.tag
    })
    // Why the resolved id, even when the request named none: an omitted source is the primary,
    // and the status must name the publisher whose installer it points at.
    this.sendStatus({
      state: 'error',
      message: describeRefusedCrossSourceJump(source),
      userInitiated: true,
      releaseSource: source.id,
      manualInstallUrl: getReleaseTagPageUrl(repo, target.tag)
    })
  }

  /** Pin any published channel/tag, including deliberate downgrades that keep the daemon protocol. */
  protected async checkForPinnedBuild(target: PinnedBuildTarget): Promise<void> {
    const { channel, tag } = target
    if (!app.isPackaged) {
      this.sendStatus({ state: 'not-available', userInitiated: true })
      return
    }
    // Why primary, not the running source: an omitted source must match listBuilds' default, or the
    // picker on a fork build lists upstream tags and then resolves them against the fork.
    const source = target.source ? getReleaseSource(target.source) : PRIMARY_RELEASE_SOURCE
    if (!source) {
      this.sendStatus({
        state: 'error',
        message: `Unknown release source "${target.source}".`,
        userInitiated: true
      })
      return
    }
    // Enforce platform artifact availability in main; renderer-disabled options do not protect IPC.
    if (!isChannelSupportedOnPlatform(channel, process.platform, process.arch)) {
      this.sendStatus({
        state: 'error',
        ...updaterCodedMessage('channelUnsupportedPlatform', {
          channel: RELEASE_CHANNEL_LABELS[channel]
        }),
        userInitiated: true
      })
      return
    }
    // Why: dev channels are the primary source's; another source is one series and has no such repo.
    if (source.prereleaseIdentifier !== null && hasDedicatedReleaseRepo(channel)) {
      this.sendStatus({
        state: 'error',
        message: `${source.label} publishes no ${RELEASE_CHANNEL_LABELS[channel]} channel.`,
        userInitiated: true
      })
      return
    }
    const runningSource = this.getRunningReleaseSource()
    // Why only await a candidate: the gate stays synchronous everywhere the custom installer cannot apply.
    const macSelfUpdate = getMacSelfUpdateSupport().supported && (await isMacSelfUpdateActive())
    if (
      requiresManualInstall({
        platform: process.platform,
        running: { source: runningSource, channel: getVersionChannel(app.getVersion()) },
        target: { source: source.id, channel },
        macSelfUpdate
      })
    ) {
      if (source.id !== runningSource) {
        this.refusePinnedBuild(target, source)
        return
      }
      this.sendStatus({
        state: 'error',
        ...updaterCodedMessage('unsignedDevChannel', { channel: RELEASE_CHANNEL_LABELS[channel] }),
        userInitiated: true
      })
      return
    }
    if (this.currentStatus.state === 'checking' || this.currentStatus.state === 'downloading') {
      return
    }
    if (this.localBuildSelectionInProgress || this.pinnedBuildSelectionInProgress) {
      return
    }
    this.pinnedBuildSelectionInProgress = true
    try {
      const resolved = resolveTargetBuild(channel, tag, source, target.version)
      const compatibilityError = profileStateRollbackError(resolved.version)
      if (compatibilityError) {
        throw compatibilityError
      }
      if (compareVersions(resolved.version, app.getVersion()) === 0) {
        this.sendSettledCheckStatus({ state: 'not-available', userInitiated: true })
        return
      }
      this.closeLocalBuildFeed()
      this.activeUpdateSource = hasDedicatedReleaseRepo(channel) ? channel : 'release'
      this.isPinnedBuildActive = true
      this.activeReleaseSource = source.id
      this.pinnedAutoDownloadPending = target.autoDownload
      this.clearPrereleaseFallbackContext()
      this.clearPublishingWindowLastGoodCheck()
      this.clearAvailableUpdateContext()
      this.delayedUpdate = null
      this.activeUpdateNudgeId = null
      this.userInitiatedCheck = true
      this.sendStatus({ state: 'checking', userInitiated: true })
      if (source.id !== runningSource) {
        recordUpdaterLifecycle('cross_source_install_requested', {
          from: runningSource,
          to: source.id,
          tag,
          autoDownload: target.autoDownload
        })
      }
      // Begin the pinned attempt before any async probe so a failing background preflight
      // cannot clear isPinnedBuildActive / allowDowngrade, or pin its own feed, while we await HEAD.
      const attemptId = this.beginUpdateCheckAttempt()
      let useLegacyWindowsChannel = false
      if (process.platform === 'win32' && !hasDedicatedReleaseRepo(channel)) {
        // Pre-bridge historical tags only published latest*.yml; only fall back on a confirmed 404
        // so bridge/post-switch releases always read stable*.yml.
        const bridgeHead = await requestReleaseHead(
          `${resolved.feedUrl}/${getPlatformManifestName()}`,
          'manual'
        )
        if (!this.isActiveUpdateCheckAttempt(attemptId)) {
          return
        }
        useLegacyWindowsChannel = bridgeHead?.statusCode === 404
      }
      const feed = getGenericUpdateFeedOptions(resolved.feedUrl, {
        releaseChannel: channel,
        useLegacyWindowsChannel
      })
      const verdict = await readPinnedManifest(resolved, source, feed)
      if (!this.isActiveUpdateCheckAttempt(attemptId)) {
        return
      }
      assertPinnedManifestReady(verdict, resolved, source)
      const updater = this.getAutoUpdater()
      // Explicit older-tag jumps must bypass newer-only filtering.
      updater.allowDowngrade = true
      updater.disableDifferentialDownload = true
      updater.allowPrerelease = true
      console.info(
        `[updater] pinned to ${source.id} ${channel} build ${resolved.tag} → ${resolved.feedUrl}`
      )
      // Why expectedVersion: an engine that reads the manifest itself must install this tag's build and nothing else.
      updater.setFeedURL({ ...feed, expectedVersion: resolved.version })
      this.availableReleaseUrl = resolved.feedUrl
      this.markUpdateCheckLaunched(attemptId)
      await updater.checkForUpdates()
      this.handleSettledUpdateCheckPromise(attemptId)
    } catch (error) {
      this.userInitiatedCheck = false
      // Why not pinnedReleaseSourceForStatus: the engine's error event settles this same failure
      // first and hands the feed back, and this status must repeat that one, not strip its source.
      const releaseSource = source.id !== runningSource ? source.id : undefined
      this.clearAvailableUpdateContext()
      this.restoreReleaseUpdateSource()
      this.sendSettledCheckStatus({
        state: 'error',
        ...updaterErrorMessage(error),
        userInitiated: true,
        ...readUpdateErrorPresentation(error),
        ...(releaseSource ? { releaseSource } : {})
      })
    } finally {
      this.pinnedBuildSelectionInProgress = false
      // Why: electron-updater reports 'available' while checkForUpdates() is still awaited, and
      // downloadUpdate() refuses to run mid-selection — so a requested download starts here.
      this.startPinnedAutoDownloadIfRequested(this.currentStatus)
    }
  }
}
