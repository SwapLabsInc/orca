import { useAppStore } from '../../store'
import { attachHiddenVmCheckoutsToMain } from './vm-create-hidden-checkouts'

/** Mirror VM lifecycle status (suspend, resume, cleanup) so host health reads it live. */
export function registerEphemeralVmLifecycleIpcBridge(unsubs: (() => void)[]): void {
  attachHiddenVmCheckoutsToMain()
  const api = window.api?.ephemeralVm
  if (!api?.listRuntimes) {
    return
  }
  if (typeof api.nodiaFleet === 'function') {
    let disposed = false
    let stop: (() => void) | undefined
    unsubs.push(() => {
      disposed = true
      stop?.()
    })
    void import('./nodia-monitor').then(({ startNodiaMonitor }) => {
      if (!disposed) {
        stop = startNodiaMonitor()
      }
    })
  }
  const refresh = (): void => {
    void useAppStore
      .getState()
      .refreshEphemeralVmRuntimes()
      .catch((error) => console.error('Failed to read ephemeral VM runtimes:', error))
  }
  if (api.onRuntimesChanged) {
    unsubs.push(api.onRuntimesChanged(refresh))
  }
  refresh()
}
