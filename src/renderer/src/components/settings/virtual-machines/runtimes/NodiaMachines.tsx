// @protected-copy
import { useEffect, useRef, useState } from 'react'
import type {
  NodiaFleetRequest,
  NodiaMachine,
  NodiaPolicy
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-fleet'
import { NodiaWorkspace } from './NodiaWorkspace'
import { HostListOverflowNote } from '@/components/host-picker/HostListOverflowNote'
import { HostListSearchField } from '@/components/host-picker/HostListSearchField'
import { useBoundedHostRows } from '@/components/host-picker/use-bounded-host-rows'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { SettingsGroup, SettingsGroupScrollRows } from '../../section-layout/SettingsGroup'

type Request = Exclude<NodiaFleetRequest, { action: 'tick' }>
type Run = (request: Request) => void

function mergeMachines(previous: NodiaMachine[], current: NodiaMachine[]) {
  // Keep recovery commands selectable between successful refreshes.
  const commands = new Map(previous.map(({ id, sshCommand }) => [id, sshCommand]))
  return current.map((machine) => {
    const command = commands.get(machine.id)
    if (command && machine.state === 'RUNNING' && machine.orphan && !machine.sshCommand) {
      return { ...machine, sshCommand: command }
    }
    return machine
  })
}

export function NodiaMachines({ onChanged }: { onChanged: () => void }) {
  const t = useTranslate()
  const mounted = useMountedRef()
  const inFlight = useRef(false)
  const [machines, setMachines] = useState<NodiaMachine[]>([])
  const [refreshMs, setRefreshMs] = useState<number | null>(30_000)
  const [policy, setPolicy] = useState<NodiaPolicy>()
  const [pending, setPending] = useState<Request['action']>()
  const [message, setMessage] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [confirm, setConfirm] = useState<NodiaMachine>()
  const [asOf, setAsOf] = useState(0)
  const run = useLatestHandler(async (request: Request) => {
    const api = window.api.ephemeralVm
    if (!api?.nodiaFleet || inFlight.current) {
      return
    }
    inFlight.current = true
    setPending(request.action)
    const result = await api.nodiaFleet(request).catch(() => null)
    inFlight.current = false
    if (!mounted.current) {
      return
    }
    setPending(undefined)
    setMessage(result?.message)
    if (!result) {
      setFailed(true)
    } else {
      setFailed(Boolean(result.error))
      if (result.policy) {
        setPolicy(result.policy)
      }
      if (result.nextTickMs !== undefined) {
        setRefreshMs(result.nextTickMs)
      }
      if (!result.error || result.machines.length) {
        setAsOf(Date.now())
        setMachines((previous) => mergeMachines(previous, result.machines))
      }
    }
    if (request.action !== 'list') {
      onChanged()
    }
  })
  const refresh = !confirm && !failed && refreshMs !== null
  useEffect(() => {
    if (refresh) {
      return installWindowVisibilityInterval({
        run: () => void run({ action: 'list' }),
        intervalMs: refreshMs
      })
    }
    return undefined
  }, [refresh, refreshMs, run])
  const rows = useBoundedHostRows(
    machines.map((vm) => ({ id: vm.id, label: vm.name, machine: vm }))
  )

  if (!machines.length && !failed) {
    return null
  }
  const title = t('nodia.fleet.title', 'Nodia VMs')
  const busy = Boolean(pending)
  const canPause = machines.some((machine) => machine.canPause && machine.state === 'RUNNING')
  return (
    <SettingsGroup
      title={title}
      description={
        policy
          ? t(
              'nodia.fleet.info',
              'Nodia pauses after {{minutes}} idle minutes. Active chats and workspace input keep VMs running past the {{hours}}-hour limit. Pause all affects only VMs managed on this computer.',
              { minutes: policy.idleMs / 60000, hours: policy.windowMs / 3600000 }
            )
          : undefined
      }
      action={
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={() => void run({ action: 'list' })}
          >
            {t('nodia.fleet.refresh', 'Refresh')}
          </Button>
          {canPause && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy || failed}
              onClick={() => void run({ action: 'pauseAll' })}
            >
              {t('nodia.fleet.pauseAll', 'Pause all')}
            </Button>
          )}
        </div>
      }
      wrapAction
    >
      {pending && (
        <DelayedLoadingStatus
          className="empty:hidden my-2"
          label={
            pending === 'list'
              ? t('nodia.fleet.checking', 'Checking VM status…')
              : t('nodia.fleet.updating', 'Updating VMs…')
          }
        />
      )}
      {failed && (
        <p role="alert" className="py-3 text-xs text-destructive">
          {message ||
            t(
              'nodia.fleet.failed',
              'Couldn’t verify all VMs. Check Luxor and refresh before retrying.'
            )}
        </p>
      )}
      {rows.searchable && <HostListSearchField value={rows.query} onChange={rows.setQuery} />}
      <SettingsGroupScrollRows rowCount={rows.shown.length} label={title}>
        {rows.shown.map(({ machine }) => (
          <MachineRow
            key={machine.id}
            machine={machine}
            asOf={asOf}
            disabled={busy || failed}
            run={run}
            destroy={() => setConfirm(machine)}
          />
        ))}
      </SettingsGroupScrollRows>
      <HostListOverflowNote hiddenCount={rows.hiddenCount} />
      <Dialog
        open={Boolean(confirm)}
        onOpenChange={(open) => {
          if (!open) {
            setConfirm(undefined)
          }
        }}
      >
        <DialogContent size="confirm" surface="security" scrollable>
          <DialogHeader>
            <DialogTitle className="[overflow-wrap:anywhere]">
              {t('nodia.fleet.destroyTitle', 'Destroy {{name}}?', { name: confirm?.name ?? '' })}
            </DialogTitle>
            <DialogDescription>
              {t(
                'nodia.fleet.destroyWarning',
                'This permanently deletes the VM and its files. Check the VM ID before continuing.'
              )}
            </DialogDescription>
            <code className="select-text text-xs [overflow-wrap:anywhere]">{confirm?.id}</code>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(undefined)}>
              {t('nodia.cancel', 'Cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={busy || failed}
              onClick={() => {
                if (confirm) {
                  void run({ action: 'destroy', id: confirm.id })
                  setConfirm(undefined)
                }
              }}
            >
              {t('nodia.fleet.destroy', 'Destroy VM')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsGroup>
  )
}

function MachineRow({
  machine,
  asOf,
  disabled,
  run,
  destroy
}: {
  machine: NodiaMachine
  asOf: number
  disabled: boolean
  run: Run
  destroy: () => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
  const {
    id,
    state,
    orphan,
    canPause,
    canRecover,
    canDestroy,
    sshCommand,
    runningSeconds,
    totalUsd
  } = machine
  const running = state === 'RUNNING'
  const label = running
    ? t('nodia.running', 'Running')
    : state === 'PAUSED'
      ? t('nodia.fleet.paused', 'Paused')
      : state
  return (
    <div data-settings-row="" className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0 flex-1 basis-72 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{machine.name}</span>
          <span className="text-xs text-muted-foreground">{label}</span>
          {orphan && (
            <Badge variant="compactOutline">{t('nodia.fleet.unattached', 'Unattached')}</Badge>
          )}
        </div>
        {machine.cpu > 0 && (
          <>
            <p className="text-settings-detail text-muted-foreground">
              {t(
                'nodia.fleet.size',
                '{{cpu}} vCPU · {{memory}} GB RAM · {{disk}} GB disk · ≈{{rate}}/hr',
                {
                  cpu: machine.cpu,
                  memory: machine.memoryGb,
                  disk: machine.diskGb,
                  rate: money.format(machine.hourly)
                }
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {runningSeconds == null
                ? t('nodia.fleet.noRuntime', 'Runtime unavailable')
                : t('nodia.fleet.billed', '{{minutes}} min billed', {
                    minutes: (runningSeconds / 60).toLocaleString(locale, {
                      maximumFractionDigits: 1
                    })
                  })}
              {' · '}
              {totalUsd == null
                ? t('nodia.fleet.noCost', 'Cost unavailable')
                : t('nodia.fleet.total', '{{cost}} total before credits', {
                    cost: money.format(totalUsd)
                  })}
            </p>
          </>
        )}
        {running && <Deadlines machine={machine} asOf={asOf} />}
        {orphan && canRecover && state === 'PAUSED' && (
          <p className="text-xs text-muted-foreground">
            {t('nodia.fleet.resumeBilling', 'Reconnecting resumes compute charges.')}
          </p>
        )}
        {orphan && !canRecover && !canDestroy && (
          <p className="text-xs text-muted-foreground">
            {t('nodia.fleet.dashboard', 'Review this VM in the Luxor dashboard.')}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {machine.current && (running || state === 'PAUSED') && (
          <NodiaWorkspace
            machine={machine}
            disabled={disabled}
            refresh={() => run({ action: 'list' })}
          />
        )}
        {running && machine.canExtend && machine.limitAt != null && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={() => run({ action: 'extend', id, limitAt: machine.limitAt! })}
          >
            {t('nodia.fleet.extend', 'Extend {{hours}}h', { hours: machine.windowMs / 3600000 })}
          </Button>
        )}
        {running && canPause && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={disabled}
            onClick={() => run({ action: 'pause', id })}
          >
            {t('nodia.fleet.pause', 'Pause')}
          </Button>
        )}
        {orphan && canRecover && !sshCommand && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={disabled}
            onClick={() => run({ action: 'reconnect', id })}
          >
            {t('nodia.fleet.reconnect', 'Reconnect')}
          </Button>
        )}
        {orphan && canDestroy && (
          <Button type="button" variant="ghost" size="xs" disabled={disabled} onClick={destroy}>
            {t('nodia.fleet.destroy', 'Destroy VM')}
          </Button>
        )}
      </div>
      {sshCommand && (
        <label className="w-full space-y-1 text-xs text-muted-foreground">
          {t('nodia.fleet.ssh', 'Run this command in a local terminal to connect by SSH.')}
          <Input
            variant="code"
            readOnly
            value={sshCommand}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
    </div>
  )
}

function Deadlines({ machine, asOf }: { machine: NodiaMachine; asOf: number }) {
  const t = useTranslate()
  const { deadline, limitAt } = machine
  const minutes = (time: number) => Math.max(0, Math.ceil((time - asOf) / 60000))
  const idle =
    deadline && limitAt && deadline < limitAt
      ? t('nodia.fleet.idle', 'Idle pause in {{minutes}} min', { minutes: minutes(deadline) })
      : null
  const limit = limitAt
    ? t('nodia.fleet.limit', 'Runtime limit in {{minutes}} min', { minutes: minutes(limitAt) })
    : null
  if (deadline && !limitAt) {
    return (
      <p className="text-xs">
        {t('nodia.fleet.deadline', 'Provider deadline in {{minutes}} min', {
          minutes: minutes(deadline)
        })}
      </p>
    )
  }
  return idle || limit ? (
    <p className="text-xs">{[idle, limit].filter(Boolean).join(' · ')}</p>
  ) : null
}
