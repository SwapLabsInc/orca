import { REMOTE_SERVER_UPDATE_PINNED_CAPABILITY } from '../../../../shared/remote-runtime/host-catalog/remote-server-update'
import { isSwapLabsBuild } from '../../../../shared/updater/swaplabs-release'

export { REMOTE_SERVER_UPDATE_CAPABILITY } from '../../../../shared/remote-runtime/host-catalog/remote-server-update'

/** LOCAL: a paired client pins a release from its own feed, which a fork host cannot install. */
export function servesPinnedUpdates(capability: string, remoteUpdater: boolean): boolean {
  return (
    capability !== REMOTE_SERVER_UPDATE_PINNED_CAPABILITY || (remoteUpdater && !isSwapLabsBuild())
  )
}
