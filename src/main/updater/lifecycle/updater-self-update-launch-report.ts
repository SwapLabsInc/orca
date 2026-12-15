import type { BrowserWindow } from 'electron'
import { getMacSelfUpdateLaunchFailure } from '../mac-self-update/mac-self-update-launch-outcome'
import { UpdaterWithPinnedBuildGuards } from './updater-pinned-build-guards'
import type { UpdaterSetupOptions } from './updater-setup'

/** LOCAL: what Orca's own macOS installer changes in the updater, kept out of upstream's files. */
export class UpdaterSetupWithSelfUpdateLaunchReport extends UpdaterWithPinnedBuildGuards {
  override setupAutoUpdater(mainWindow: BrowserWindow | null, opts?: UpdaterSetupOptions): void {
    // A self-update that the helper rolled back is only visible from the build that came back.
    const failure = getMacSelfUpdateLaunchFailure()
    if (failure) {
      // Why before setup: an error status ends a running check, and setup starts the first one.
      this.getMainWindow =
        opts?.getMainWindow ?? (mainWindow ? () => mainWindow : this.getMainWindow)
      this.sendErrorStatus(failure, true)
    }
    super.setupAutoUpdater(mainWindow, opts)
  }

  private stagesBundleItself(): boolean {
    return this.autoUpdater?.installerReadinessSource === 'staged-bundle'
  }

  /** Only Squirrel stages a macOS update on download; a staged-bundle engine has nothing to defer. */
  protected override shouldDeferTeamMacStaging(): boolean {
    return !this.stagesBundleItself() && super.shouldDeferTeamMacStaging()
  }

  /** A staged-bundle engine installs only on its own restart, never on a plain quit. */
  protected override canInstallOnNormalQuit(version: string): boolean {
    return !this.stagesBundleItself() && super.canInstallOnNormalQuit(version)
  }
}
