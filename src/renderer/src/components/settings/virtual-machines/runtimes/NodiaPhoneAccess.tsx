import { useEffect, useState } from 'react'
import type { NodiaResults } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { NodiaPhonePairingDialog } from './NodiaPhonePairingDialog'

type NodiaPhoneDevice = NodiaResults['access.devices.list'][number]

function NodiaPhoneList({
  devices,
  busy,
  failed,
  onRevoke
}: {
  devices: NodiaPhoneDevice[]
  busy?: string
  failed?: string
  onRevoke: (device: string) => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [asking, setAsking] = useState<string>()
  return (
    <ul className="divide-y divide-border border-t border-border">
      {devices.map(({ device, label, scopes, until, revocation }) => (
        <li key={device} className="flex items-center justify-between gap-3 py-3">
          <div className="min-w-0 text-sm">
            <p className="truncate font-medium">
              {asking === device
                ? swapLabsString(t, 'nodiaPhoneRevokeConfirm', { name: label })
                : label}
            </p>
            <p className="text-xs text-muted-foreground">
              {revocation
                ? swapLabsString(
                    t,
                    revocation === 'pending' ? 'nodiaPhoneRevokePending' : 'nodiaPhoneRevokeDone'
                  )
                : asking === device
                  ? swapLabsString(t, 'nodiaPhoneRevokeDetail')
                  : `${swapLabsString(t, scopes.includes('attach') ? 'nodiaPhoneMayOpen' : 'nodiaPhoneMayList')}, ${swapLabsString(t, 'nodiaPhoneUntil', { date: new Date(until).toLocaleDateString(locale) })}`}
            </p>
            {failed === device && !revocation && asking !== device ? (
              <p role="alert" className="text-xs text-destructive">
                {swapLabsString(t, 'nodiaPhoneRevokeFailed')}
              </p>
            ) : null}
          </div>
          {revocation ? null : asking === device ? (
            <div className="flex gap-1.5">
              <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(undefined)}>
                {swapLabsString(t, 'nodiaPhoneCancel')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busy !== undefined}
                onClick={() => {
                  setAsking(undefined)
                  onRevoke(device)
                }}
              >
                {swapLabsString(t, 'nodiaPhoneRevoke')}
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy !== undefined}
              onClick={() => setAsking(device)}
            >
              {swapLabsString(t, 'nodiaPhoneRevoke')}
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

export function NodiaPhonePanel({
  devices,
  busy,
  failed,
  onPair,
  onRevoke
}: {
  devices: NodiaPhoneDevice[]
  busy?: string
  /** The phone whose last revocation Nodia did not confirm. */
  failed?: string
  onPair?: () => void
  onRevoke: (device: string) => void
}) {
  const t = useTranslate()
  const count = devices.filter((d) => !d.revocation).length
  return (
    <SettingsGroup
      title={swapLabsString(t, 'nodiaPhoneTitle')}
      description={
        <>
          {swapLabsString(t, 'nodiaPhoneDescription')}
          <span className="block">{swapLabsString(t, 'nodiaPhoneAddresses')}</span>
        </>
      }
    >
      <div className="flex items-center justify-between gap-3 py-3">
        <p className="text-sm">
          {count === 0
            ? swapLabsString(t, 'nodiaPhoneNone')
            : swapLabsString(t, count === 1 ? 'nodiaPhoneCount_one' : 'nodiaPhoneCount_other', {
                count
              })}
        </p>
        {onPair ? (
          <Button type="button" variant="outline" size="sm" onClick={onPair}>
            {swapLabsString(t, 'nodiaPhonePair')}
          </Button>
        ) : null}
      </div>
      {devices.length ? (
        <NodiaPhoneList devices={devices} busy={busy} failed={failed} onRevoke={onRevoke} />
      ) : null}
    </SettingsGroup>
  )
}

export function NodiaPhoneAccess() {
  const mounted = useMountedRef()
  const [status, setStatus] = useState<{ pairing: string; devices: NodiaPhoneDevice[] }>()
  const [pairing, setPairing] = useState(false)
  const [busy, setBusy] = useState<string>()
  const [failed, setFailed] = useState<string>()
  const [turn, setTurn] = useState(0)
  const reload = () => setTurn((n) => n + 1)
  useEffect(() => {
    let stale = false
    const ask = window.api.ephemeralVm?.nodia
    const read = async () => {
      // Only two valid answers show this at all: older hosts and the web client give none.
      const known = await ask?.({ method: 'access.capabilities' })
      const listed = known?.ok ? await ask?.({ method: 'access.devices.list' }) : undefined
      if (!stale && known?.ok && listed?.ok) {
        setStatus({ pairing: known.result.pairing, devices: listed.result })
      }
    }
    void read().catch(() => {})
    return () => {
      stale = true
    }
  }, [turn])

  // Nobody can set the app's address from here, so without it only paired phones are worth showing.
  const pairable = status?.pairing !== 'needs_app'
  if (!status || !(pairable || status.devices.some((device) => !device.revocation))) {
    return null
  }
  const revoke = async (device: string) => {
    setBusy(device)
    setFailed(undefined)
    const reply = await window.api.ephemeralVm
      .nodia({ method: 'access.devices.revoke', device })
      .catch(() => null)
    if (mounted.current) {
      setBusy(undefined)
      setFailed(reply?.ok ? undefined : device)
      reload()
    }
  }
  return (
    <>
      <NodiaPhonePanel
        devices={status.devices}
        busy={busy}
        failed={failed}
        onPair={pairable ? () => setPairing(true) : undefined}
        onRevoke={(device) => void revoke(device)}
      />
      {pairing ? (
        <NodiaPhonePairingDialog
          onPaired={reload}
          onClose={() => {
            setPairing(false)
            reload()
          }}
        />
      ) : null}
    </>
  )
}
