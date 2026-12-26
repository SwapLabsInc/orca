import type { UpdateCheckOptions, UpdateStatus } from '../../../shared/updater/update-status-types'
import type { UpdateFeed } from '../releases/update-feed'

/**
 * LOCAL (#174): whether a routine check must leave a staged pinned build alone. It stays registered
 * with electron-updater's quit handler, so unpinning would report "latest" while quitting still
 * installs it. It is restarted into or not at all.
 */
export function keepsStagedPinnedBuild(
  feed: Pick<UpdateFeed, 'isPinnedBuild'>,
  status: UpdateStatus,
  options?: UpdateCheckOptions
): boolean {
  const picksBuild = options?.localBuild || (options?.targetTag && options.channel)
  return !picksBuild && feed.isPinnedBuild && status.state === 'downloaded'
}
