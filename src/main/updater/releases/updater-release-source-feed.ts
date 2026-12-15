import { app } from 'electron'
import {
  getReleaseSourceOrPrimary,
  isMultiSourceBuild,
  type ReleaseSource
} from '../../../shared/updater/release-sources'
import { UpdaterInstallExecution } from '../lifecycle/updater-install-execution'
import type { UpdateCheckVariant } from '../lifecycle/updater-types'
import { recordRoutineCheckSkippedForUnknownSource } from '../updater-release-sources'
import { getReleaseDownloadUrl } from './updater-release-readiness'
import { getLatestReleaseDownloadUrl } from '../../updater-release-urls'

/** LOCAL: the release source a routine check reads, and what that source changes about the check. */
type RoutineReleaseFeed = {
  currentVersion: string
  source: ReleaseSource
}

/** LOCAL: the fork's side of `pinDefaultReleaseFeed`, whose upstream file sits at its line limit. */
export abstract class UpdaterReleaseSourceFeed extends UpdaterInstallExecution {
  /** Null when no configured source owns this build, so a routine check has no feed to read. */
  protected resolveRoutineReleaseFeed(variant: UpdateCheckVariant): RoutineReleaseFeed | null {
    const currentVersion = app.getVersion()
    const runningSource = this.getRunningReleaseSource()
    if (runningSource === null && isMultiSourceBuild()) {
      // Why not the primary: no configured source owns this build, so no feed is its own, and the
      // primary's would offer upstream's release over it. Only an explicit pinned jump may cross.
      this.clearPrereleaseFallbackContext()
      this.clearPublishingWindowLastGoodCheck()
      recordRoutineCheckSkippedForUnknownSource(currentVersion, variant)
      return null
    }
    // Why sticky: routine checks only ever read the running build's own source, so a fork build is never offered upstream's newer semver.
    return { currentVersion, source: getReleaseSourceOrPrimary(runningSource) }
  }

  /** A placeholder: every check pins a concrete tag first; this only names the running source's repo. */
  protected getRunningSourceLatestDownloadUrl(): string {
    return getLatestReleaseDownloadUrl(getReleaseSourceOrPrimary(this.getRunningReleaseSource()))
  }

  protected getRunningSourceDownloadUrl(tag: string): string {
    return getReleaseDownloadUrl(tag, getReleaseSourceOrPrimary(this.getRunningReleaseSource()))
  }

  protected reportPreflightSuperseded(currentVersion: string): 'superseded' {
    console.info(`[updater] release feed preflight superseded: current=${currentVersion}`)
    return 'superseded'
  }
}
