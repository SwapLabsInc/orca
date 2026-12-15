import type {
  InstallReadiness,
  LinuxPackageInstallInstructions,
  QuitAndInstallAdmission,
  ReleaseBuildListResult,
  ReleaseSourceStatus,
  UpdateCheckOptions,
  UpdateStatus
} from '../../../shared/updater/update-status-types'
import type { ReleaseChannel } from '../../../shared/updater/release-channel'
import type { ReleaseSourceId } from '../../../shared/updater/release-sources'

export type UpdaterApi = {
  getVersion: () => Promise<string>
  getStatus: () => Promise<UpdateStatus>
  check: (options?: UpdateCheckOptions) => Promise<void>
  download: () => Promise<void>
  quitAndInstall: () => Promise<QuitAndInstallAdmission>
  /** Desktop-only. Read-only preview of a manual restart for `expectedVersion`. */
  getInstallReadiness: (expectedVersion?: string) => Promise<InstallReadiness>
  dismissNudge: () => Promise<void>
  dismissAvailableUpdate: () => Promise<void>
  snoozeRequiredUpdate: () => Promise<void>
  /** Desktop-only. Rejects unless the current status carries `linux-package-install` recovery. */
  getLinuxPackageInstallInstructions: () => Promise<LinuxPackageInstallInstructions>
  /** Desktop-only. Reveals the revalidated cached package in the native file manager. */
  showLinuxPackage: () => Promise<void>
  /** Use force to bypass the cache only for an explicit refresh.
   *  `source` lists another configured release source; absent means the primary. */
  listBuilds: (
    channel: ReleaseChannel,
    options?: { force?: boolean; source?: ReleaseSourceId }
  ) => Promise<ReleaseBuildListResult>
  /** Desktop-only. Every configured release source with its newest build; `force` bypasses the
   *  main-process list cache, as a "Check for updates" click should. */
  listSources: (options?: { force?: boolean }) => Promise<ReleaseSourceStatus[]>

  onStatus: (callback: (status: UpdateStatus) => void) => () => void
  onClearDismissal: (callback: () => void) => () => void
}
