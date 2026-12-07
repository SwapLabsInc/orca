import { app } from 'electron'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import {
  getVersionReleaseSource,
  isMultiSourceBuild,
  type ReleaseSourceId
} from '../../../shared/updater/release-sources'
import { UpdaterState } from './updater-state'

/** LOCAL: the release-source side of `UpdaterStatus`, whose file would pass its line limit with it. */
export abstract class UpdaterReleaseSourceStatus extends UpdaterState {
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
}
