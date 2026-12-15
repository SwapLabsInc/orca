import type { UpdateCheckOptions } from '../../../shared/updater/update-status-types'
import { UpdaterSetup } from './updater-setup'

/** LOCAL: two fixes for a build pinned from the channel picker, kept out of upstream's files. */
export class UpdaterWithPinnedBuildGuards extends UpdaterSetup {
  protected override beginUpdateCheckAttempt(): number {
    // Why kept across the call: a background check marks its launch before it begins its attempt.
    const launchPending = this.backgroundCheckLaunchPending
    const attemptId = super.beginUpdateCheckAttempt()
    this.backgroundCheckLaunchPending = launchPending
    return attemptId
  }

  protected override finishActiveUpdateCheckAttempt(): void {
    super.finishActiveUpdateCheckAttempt()
    // Why: the launch-pending flag belongs to the attempt. A result status sent mid-preflight (a
    // pinned build refused, a same-version pin, a dismiss) ends the attempt; a flag that outlived it
    // deferred every later check as "already in flight", with no stall timer left to clear it.
    this.backgroundCheckLaunchPending = false
  }

  override checkForUpdatesFromMenu(options?: UpdateCheckOptions): void {
    const picksBuild = options?.localBuild || (options?.targetTag && options.channel)
    // Why: a staged pinned build stays registered with electron-updater's quit handler, so unpinning
    // here would report "latest" while quitting still installs it. It is restarted into or not at all.
    if (!picksBuild && this.isPinnedBuildActive && this.currentStatus.state === 'downloaded') {
      return
    }
    super.checkForUpdatesFromMenu(options)
  }
}
