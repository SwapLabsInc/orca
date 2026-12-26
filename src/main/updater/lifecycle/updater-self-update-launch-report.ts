import { getMacSelfUpdateLaunchFailure } from '../mac-self-update/mac-self-update-launch-outcome'
import type { UpdateStatusPublisher } from './update-status-publisher'

/**
 * LOCAL (#16): shows a self-update that the helper rolled back, which only the build that came back
 * can tell. Call it before setup starts the first check, since an error status ends a running one.
 */
export function reportMacSelfUpdateLaunchFailure(
  status: Pick<UpdateStatusPublisher, 'sendError'>
): void {
  const failure = getMacSelfUpdateLaunchFailure()
  if (failure) {
    status.sendError(failure, true)
  }
}
