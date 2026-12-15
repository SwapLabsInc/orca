import { REMOTE_SERVER_UPDATE_PINNED_CAPABILITY } from '../../../../shared/remote-runtime/host-catalog/remote-server-update'
import { takesPinned } from '../../../../shared/updater/release-sources'

export { REMOTE_SERVER_UPDATE_CAPABILITY } from '../../../../shared/remote-runtime/host-catalog/remote-server-update'

/** LOCAL: a pinned tag names a primary-source release, and a multi-source host never leaves its source. */
export function servesPinnedUpdates(
  capability: string,
  remoteUpdater: Parameters<typeof takesPinned>[0]
): boolean {
  return capability !== REMOTE_SERVER_UPDATE_PINNED_CAPABILITY || takesPinned(remoteUpdater)
}
