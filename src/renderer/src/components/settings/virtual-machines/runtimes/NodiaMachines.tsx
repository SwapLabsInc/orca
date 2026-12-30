import { useEffect, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import type { NodiaAgent } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-access'
import type {
  NodiaFleetRequest,
  NodiaMachine,
  NodiaPolicy
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-fleet'
import { agentNames, ReconnectLogin } from './NodiaWorkspace'
import { AwaySetting } from '@/components/new-workspace/setup/NodiaAway'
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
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
  const [login, setLogin] = useState<{ machine: NodiaMachine; agent: NodiaAgent }>()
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
  const refresh = !confirm && !login && !failed && refreshMs !== null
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
  const title = swapLabsString(t, 'luxorVmsTitle')
  const busy = Boolean(pending)
  const canPause = machines.some((machine) => machine.canPause && machine.state === 'RUNNING')
  return (
    <SettingsGroup
      title={title}
      description={
        policy
          ? swapLabsString(t, 'luxorVmsInfo', {
              minutes: policy.idleMs / 60000,
              hours: policy.windowMs / 3600000
            })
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
            {swapLabsString(t, 'luxorRefresh')}
          </Button>
          {canPause && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy || failed}
              onClick={() => void run({ action: 'pauseAll' })}
            >
              {swapLabsString(t, 'luxorPauseAll')}
            </Button>
          )}
        </div>
      }
      wrapAction
    >
      {pending && (
        <DelayedLoadingStatus
          className="empty:hidden my-2"
          label={swapLabsString(t, pending === 'list' ? 'luxorVmsChecking' : 'luxorVmsUpdating')}
        />
      )}
      {failed && (
        <p role="alert" className="py-3 text-xs text-destructive">
          {message || swapLabsString(t, 'luxorVmsFailed')}
        </p>
      )}
      <AwaySetting />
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
            reconnectLogin={
              typeof window.api.ephemeralVm?.nodiaWorkspace === 'function'
                ? (agent) => setLogin({ machine, agent })
                : undefined
            }
          />
        ))}
      </SettingsGroupScrollRows>
      <HostListOverflowNote hiddenCount={rows.hiddenCount} />
      {login && <ReconnectLogin {...login} onClose={() => setLogin(undefined)} />}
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
              {swapLabsString(t, 'luxorDestroyTitle', { name: confirm?.name ?? '' })}
            </DialogTitle>
            <DialogDescription>{swapLabsString(t, 'luxorDestroyWarning')}</DialogDescription>
            <code className="select-text text-xs [overflow-wrap:anywhere]">{confirm?.id}</code>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(undefined)}>
              {swapLabsString(t, 'luxorCancel')}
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
              {swapLabsString(t, 'luxorDestroy')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsGroup>
  )
}

export function MachineRow({
  machine,
  asOf,
  disabled,
  run,
  destroy,
  reconnectLogin
}: {
  machine: NodiaMachine
  asOf: number
  disabled: boolean
  run: Run
  destroy: () => void
  reconnectLogin?: (agent: NodiaAgent) => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
  const { id, state, orphan, canRecover, canDestroy, sshCommand, totalUsd, limitAt } = machine
  const running = state === 'RUNNING'
  const pauseAt = Math.min(machine.deadline ?? Infinity, limitAt ?? Infinity)
  const extend = running && machine.canExtend && limitAt != null
  const logins = running && machine.current && !orphan ? reconnectLogin : undefined
  const reconnect = orphan && canRecover && !sshCommand
  const remove = orphan && canDestroy
  return (
    <div data-settings-row="" className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0 flex-1 basis-72 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="truncate text-sm font-medium">{machine.name}</span>
          <span className="text-xs text-muted-foreground">
            {running
              ? swapLabsString(t, 'luxorRunning')
              : state === 'PAUSED'
                ? swapLabsString(t, 'luxorPaused')
                : state}
          </span>
          {running && Number.isFinite(pauseAt) && (
            <span className="text-xs">
              {swapLabsString(t, 'luxorPausesIn', {
                minutes: Math.max(0, Math.ceil((pauseAt - asOf) / 60000))
              })}
            </span>
          )}
          {orphan && <Badge variant="compactOutline">{swapLabsString(t, 'luxorUnattached')}</Badge>}
        </div>
        {machine.cpu > 0 && (
          <p className="text-settings-detail text-muted-foreground">
            {swapLabsString(t, 'luxorVmSize', {
              cpu: machine.cpu,
              memory: machine.memoryGb,
              disk: machine.diskGb,
              rate: money.format(machine.hourly)
            })}
            {totalUsd != null &&
              ` · ${swapLabsString(t, 'luxorCostSoFar', { cost: money.format(totalUsd) })}`}
          </p>
        )}
        {orphan && canRecover && state === 'PAUSED' && (
          <p className="text-xs text-muted-foreground">{swapLabsString(t, 'luxorResumeBilling')}</p>
        )}
        {orphan && !canRecover && !canDestroy && (
          <p className="text-xs text-muted-foreground">{swapLabsString(t, 'luxorDashboardHint')}</p>
        )}
      </div>
      <div className="flex items-center gap-1">
        {running && machine.canPause && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={disabled}
            onClick={() => run({ action: 'pause', id })}
          >
            {swapLabsString(t, 'luxorPause')}
          </Button>
        )}
        {(extend || logins || reconnect || remove) && (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost-muted-inset"
                    size="icon-xs"
                    aria-label={swapLabsString(t, 'luxorMoreActionsFor', { name: machine.name })}
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {swapLabsString(t, 'luxorMoreActions')}
              </TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end">
              {extend && (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={() => run({ action: 'extend', id, limitAt })}
                >
                  {swapLabsString(t, 'luxorExtend', { hours: machine.windowMs / 3600000 })}
                </DropdownMenuItem>
              )}
              {logins &&
                (['claude', 'codex'] as const).map((agent) => (
                  <DropdownMenuItem key={agent} onSelect={() => logins(agent)}>
                    {swapLabsString(t, 'luxorReconnectLogin', { agent: agentNames[agent] })}
                  </DropdownMenuItem>
                ))}
              {reconnect && (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={() => run({ action: 'reconnect', id })}
                >
                  {swapLabsString(t, 'luxorReconnectSsh')}
                </DropdownMenuItem>
              )}
              {remove && (
                <DropdownMenuItem variant="destructive" disabled={disabled} onSelect={destroy}>
                  {swapLabsString(t, 'luxorDestroy')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {sshCommand && (
        <label className="w-full space-y-1 text-xs text-muted-foreground">
          {swapLabsString(t, 'luxorSshHint')}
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
