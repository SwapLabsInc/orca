import { runOnlyAfterFirstWindowShown } from '../../startup/main-window/first-window-deferral'
import { reportMacSelfUpdateLaunchOutcome } from './mac-self-update-launch-outcome'

/**
 * A window that can paint is the health signal the self-update helper waits for (a fallback timer
 * would certify a renderer that hung before it); the report also says how the previous launch's
 * install went and prunes what it left behind. Headless serve opens no window and never certifies:
 * the self-updater is inactive under a supervised serve.
 */
export function scheduleMacSelfUpdateLaunchReport(isServeMode: boolean): void {
  if (!isServeMode) {
    runOnlyAfterFirstWindowShown(() => {
      reportMacSelfUpdateLaunchOutcome()
    })
  }
}
