// @protected-copy
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { NodiaMachine } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-fleet'
import { reportNodiaWork, trackNodiaActivity } from './nodia-activity'

function warn(vm: NodiaMachine, remaining: number) {
  const hard = vm.warning === 'limit' && vm.canExtend && vm.limitAt !== undefined
  const id = `nodia-warning-${vm.id}`
  toast.warning(
    hard
      ? translate('nodia.fleet.limitWarning', '{{name}} is approaching its runtime limit.', {
          name: vm.name
        })
      : translate('nodia.fleet.idleWarning', '{{name}} will pause soon due to inactivity.', {
          name: vm.name
        }),
    {
      id,
      duration: remaining,
      description: translate(
        'nodia.fleet.warningTime',
        'Scheduled to pause in {{minutes}} min. SSH connections will close.',
        { minutes: Math.ceil(remaining / 60000) }
      ),
      action:
        hard || vm.workspaceId
          ? {
              label: hard
                ? translate('nodia.fleet.extend', 'Extend {{hours}}h', {
                    hours: vm.windowMs / 3600000
                  })
                : translate('nodia.fleet.keep', 'Keep running'),
              onClick: () => {
                const failed = () =>
                  toast.error(
                    translate(
                      'nodia.fleet.keepFailed',
                      'Couldn’t extend the deadline. Check Nodia VMs in Settings.'
                    )
                  )
                void window.api.ephemeralVm
                  .nodiaFleet(
                    hard
                      ? { action: 'extend', id: vm.id, limitAt: vm.limitAt! }
                      : { action: 'tick', active: [vm.workspaceId!] }
                  )
                  .then((result) => {
                    if (
                      result.error ||
                      !result.machines.some(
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

export function startNodiaMonitor() {
  const api = window.api.ephemeralVm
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
      toast.warning(
        translate(
          'nodia.fleet.monitorError',
          'Unable to check Nodia VM deadlines. Check your connection and Tenki setup.'
        )
      )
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
      const result = await api.nodiaFleet({ action: 'tick', active: [...batch] })
      if (stopped || result.unavailable) {
        return
      }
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
          toast.warning(
            translate(
              'nodia.fleet.orphanWarning',
              'Unattached Nodia VM found. Review it in Settings under Runtime Environments.'
            ),
            { id: 'nodia-orphan' }
          )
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
  void tick()
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    stopTracking?.()
    for (const id of warnings.keys()) {
      toast.dismiss(`nodia-warning-${id}`)
    }
  }
  return { tick, stop }
}
