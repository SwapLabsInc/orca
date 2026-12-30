import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import type { NodiaMachine } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { useAppStore } from '@/store'
import { reportNodiaWork, trackNodiaActivity } from './nodia-activity'

function warn(vm: NodiaMachine, remaining: number) {
  const hard = vm.warning === 'limit' && vm.canExtend && vm.limitAt !== undefined
  const id = `nodia-warning-${vm.id}`
  toast.warning(
    swapLabsString(translate, hard ? 'luxorLimitWarning' : 'luxorIdleWarning', { name: vm.name }),
    {
      id,
      duration: remaining,
      description: swapLabsString(translate, 'luxorWarningTime', {
        minutes: Math.ceil(remaining / 60000)
      }),
      action:
        hard || vm.workspaceId
          ? {
              label: hard
                ? swapLabsString(translate, 'luxorExtend', { hours: vm.windowMs / 3600000 })
                : swapLabsString(translate, 'luxorKeepRunning'),
              onClick: () => {
                const failed = () => toast.error(swapLabsString(translate, 'luxorKeepFailed'))
                void window.api.ephemeralVm
                  .nodia(
                    hard
                      ? { method: 'fleet.extend', id: vm.id, limitAt: vm.limitAt }
                      : { method: 'fleet.tick', active: [vm.workspaceId] }
                  )
                  .then((reply) => {
                    if (
                      !reply.ok ||
                      reply.result.error ||
                      !reply.result.machines.some(
                        (item) =>
                          item.id === vm.id &&
                          item.state === 'RUNNING' &&
                          (item.deadline ?? 0) > (vm.deadline ?? 0)
                      )
                    ) {
                      failed()
                    }
                  })
                  .catch(failed)
              }
            }
          : undefined
    }
  )
}

/** Keeps Nodia informed of the VMs that agents work in, and warns before one pauses. */
export function startNodiaMonitor(): () => void {
  const api = window.api.ephemeralVm
  // Older hosts and the web client have no Nodia to keep informed.
  if (typeof api?.nodia !== 'function') {
    return () => {}
  }
  let active = new Set<string>()
  let stopTracking: (() => void) | undefined
  let stopped = false
  let busy = false
  let refresh = false
  let intervalMs = 30_000
  let warnedError = false
  const orphans = new Set<string>()
  const warnings = new Map<string, string | undefined>()
  let timer: number | undefined
  const warnFailure = () => {
    if (!stopped && !warnedError) {
      warnedError = true
      toast.warning(swapLabsString(translate, 'luxorMonitorError'))
    }
  }
  const tick = async () => {
    if (stopped) {
      return
    }
    if (busy) {
      refresh = true
      return
    }
    busy = true
    clearTimeout(timer)
    const batch = active
    active = new Set()
    let again = false
    try {
      reportNodiaWork(batch)
      const reply = await api.nodia({ method: 'fleet.tick', active: [...batch] })
      if (stopped || (reply.ok && reply.result.unavailable)) {
        return
      }
      if (!reply.ok) {
        throw new Error(reply.error.code)
      }
      const result = reply.result
      if (result.nextTickMs != null) {
        intervalMs = result.nextTickMs
        again = true
      }
      if (result.error) {
        warnFailure()
        again = true
      } else {
        warnedError = false
      }
      const imminent = new Set<string>()
      for (const vm of result.machines) {
        if (vm.orphan && !orphans.has(vm.id) && (vm.state === 'RUNNING' || vm.state === 'PAUSED')) {
          orphans.add(vm.id)
          toast.warning(swapLabsString(translate, 'luxorOrphanWarning'), { id: 'nodia-orphan' })
        }
        if (!vm.warning || !vm.deadline || !vm.canPause) {
          continue
        }
        const remaining = vm.deadline - Date.now()
        if (remaining > 0) {
          imminent.add(vm.id)
          if (!warnings.has(vm.id)) {
            warnings.set(vm.id, vm.workspaceId)
            warn(vm, remaining)
          }
        }
      }
      for (const id of warnings.keys()) {
        if (!imminent.has(id)) {
          warnings.delete(id)
          toast.dismiss(`nodia-warning-${id}`)
        }
      }
    } catch {
      warnFailure()
      again = true
    } finally {
      busy = false
      if (!stopped) {
        if (again && !stopTracking) {
          stopTracking = trackNodiaActivity((id) => {
            const fresh = !active.has(id)
            active.add(id)
            if (fresh && !warnedError && Array.from(warnings.values()).includes(id)) {
              void tick()
            }
          })
        }
        if (!again) {
          stopTracking?.()
          stopTracking = undefined
        }
        if (again || refresh) {
          timer = window.setTimeout(() => void tick(), refresh ? 1000 : intervalMs)
        }
        refresh = false
      }
    }
  }
  // Work is counted from the store, so each look waits until the store has the changed runtimes.
  const look = () =>
    void useAppStore
      .getState()
      .refreshEphemeralVmRuntimes()
      .catch(() => {})
      .then(tick)
  const unsubscribe = api.onRuntimesChanged?.(look)
  look()
  return () => {
    stopped = true
    unsubscribe?.()
    clearTimeout(timer)
    stopTracking?.()
    for (const id of warnings.keys()) {
      toast.dismiss(`nodia-warning-${id}`)
    }
  }
}
