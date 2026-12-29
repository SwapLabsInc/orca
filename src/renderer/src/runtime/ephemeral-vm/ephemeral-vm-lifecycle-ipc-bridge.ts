import { useAppStore } from '../../store'
import type { startNodiaMonitor } from './nodia-monitor'
import { attachHiddenVmCheckoutsToMain } from './vm-create-hidden-checkouts'

/** Mirror VM lifecycle status (suspend, resume, cleanup) so host health reads it live. */
export function registerEphemeralVmLifecycleIpcBridge(unsubs: (() => void)[]): void {
  attachHiddenVmCheckoutsToMain()
  const api = window.api?.ephemeralVm
  if (!api?.listRuntimes) {
    return
  }
  let monitor: ReturnType<typeof startNodiaMonitor> | undefined
  let disposed = false
  const refresh = async (): Promise<void> => {
    await useAppStore
      .getState()
      .refreshEphemeralVmRuntimes()
      .catch((error) => console.error('Failed to read ephemeral VM runtimes:', error))
    void monitor?.tick()
  }
  if (api.onRuntimesChanged) {
    unsubs.push(api.onRuntimesChanged(refresh))
  }
  const initial = refresh()
  if (typeof api.nodiaFleet === 'function') {
    unsubs.push(() => {
      disposed = true
      monitor?.stop()
    })
    void Promise.all([import('./nodia-monitor'), initial]).then(([{ startNodiaMonitor }]) => {
      if (!disposed) {
        monitor = startNodiaMonitor()
      }
    })
  }
}
