import { useEffect, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import type {
  NodiaAgent,
  NodiaFleetMethod,
  NodiaMachine,
  NodiaPolicy
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { agentNames, ReconnectLogin } from './NodiaWorkspace'
import { NodiaPhoneAccess } from './NodiaPhoneAccess'
import { NodiaSettingRow, useNodiaSettings } from './NodiaSettings'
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

type Request = { method: Exclude<NodiaFleetMethod, 'fleet.tick'>; id?: string; limitAt?: number }
type Run = (request: Request) => void

/** Everything Luxor adds to the Cloud VM settings. Each part hides itself until Nodia answers. */
export function NodiaControls() {
  return (
    <>
      <NodiaMachines />
      <NodiaPhoneAccess />
    </>
  )
}

function NodiaMachines() {
  const t = useTranslate()
  const mounted = useMountedRef()
  const inFlight = useRef(false)
  const [machines, setMachines] = useState<NodiaMachine[]>([])
  const [refreshMs, setRefreshMs] = useState<number | null>(30_000)
  const [policy, setPolicy] = useState<NodiaPolicy>()
  const [pending, setPending] = useState<Request['method']>()
  const [message, setMessage] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [confirm, setConfirm] = useState<NodiaMachine>()
  const [login, setLogin] = useState<{ machine: NodiaMachine; agent: NodiaAgent }>()
  const [asOf, setAsOf] = useState(0)
  const { listed, setListed } = useNodiaSettings()
  const run = useLatestHandler(async (request: Request) => {
    const api = window.api.ephemeralVm
    if (!api?.nodia || inFlight.current) {
      return
    }
    inFlight.current = true
    setPending(request.method)
    const reply = await api.nodia(request).catch(() => null)
    inFlight.current = false
    if (!mounted.current) {
      return
    }
    setPending(undefined)
    const result = reply?.ok ? reply.result : undefined
    setMessage(reply?.ok ? reply.result.message : reply?.error.remediation)
    setFailed(!result || Boolean(result.error))
    if (result) {
      if (result.policy) {
        setPolicy(result.policy)
      }
      if (result.nextTickMs !== undefined) {
        setRefreshMs(result.nextTickMs)
      }
      if (!result.error || result.machines.length) {
        setAsOf(Date.now())
        setMachines(result.machines)
      }
    }
  })
  const refresh = !confirm && !login && !failed && refreshMs !== null
  useEffect(() => {
    if (refresh) {
      return installWindowVisibilityInterval({
        run: () => void run({ method: 'workspace.list' }),
        intervalMs: refreshMs
      })
    }
    return undefined
  }, [refresh, refreshMs, run])
  const rows = useBoundedHostRows(
    machines.map((vm) => ({ id: vm.id, label: vm.name, machine: vm }))
  )

  // The settings show whenever Nodia answers, so also before the first VM.
  if (!machines.length && !failed && !listed?.settings.length && !listed?.problem) {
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
            onClick={() => void run({ method: 'workspace.list' })}
          >
            {swapLabsString(t, 'luxorRefresh')}
          </Button>
          {canPause && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy || failed}
              onClick={() => void run({ method: 'fleet.pauseAll' })}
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
          label={swapLabsString(
            t,
            pending === 'workspace.list' ? 'luxorVmsChecking' : 'luxorVmsUpdating'
          )}
        />
      )}
      {failed && (
        <p role="alert" className="py-3 text-xs text-destructive">
          {message || swapLabsString(t, 'luxorVmsFailed')}
        </p>
      )}
      {listed?.problem && (
        <p role="alert" className="py-3 text-xs text-destructive">
          {listed.problem}
        </p>
      )}
      {listed?.settings.map((setting) => (
        <NodiaSettingRow key={setting.id} setting={setting} onListed={setListed} />
      ))}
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
            reconnectLogin={(agent) => setLogin({ machine, agent })}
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
                  void run({ method: 'fleet.destroy', id: confirm.id })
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
  const { id, state, orphan, sshCommand, totalUsd, limitAt, deadline } = machine
  const running = state === 'RUNNING'
  const extend = running && machine.canExtend && limitAt != null
  const logins = running && machine.current && !orphan ? reconnectLogin : undefined
  // Only a VM that no workspace holds and this computer manages is recovered or destroyed here.
  const loose = orphan && machine.canPause
  const reconnect = loose && !sshCommand
  return (
    <div data-settings-row="" className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0 flex-1 basis-72 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="truncate text-sm font-medium">{machine.name}</span>
          <span className="text-xs text-muted-foreground">{machine.stateLabel}</span>
          {running && deadline != null && (
            <span className="text-xs">
              {swapLabsString(t, 'luxorPausesIn', {
                minutes: Math.max(0, Math.ceil((deadline - asOf) / 60000))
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
        {loose && state === 'PAUSED' && (
          <p className="text-xs text-muted-foreground">{swapLabsString(t, 'luxorResumeBilling')}</p>
        )}
        {orphan && !loose && (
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
            onClick={() => run({ method: 'fleet.pause', id })}
          >
            {swapLabsString(t, 'luxorPause')}
          </Button>
        )}
        {(extend || logins || loose) && (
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
                  onSelect={() => run({ method: 'fleet.extend', id, limitAt })}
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
                  onSelect={() => run({ method: 'fleet.reconnect', id })}
                >
                  {swapLabsString(t, 'luxorReconnectSsh')}
                </DropdownMenuItem>
              )}
              {loose && (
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
