import { useEffect, useId, useState } from 'react'
import type { NodiaWorkspaceReply } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-workspace'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'

const hour = 3_600_000

/** "15 minutes" or "4 hours", in the person's language. */
export function awayTime(locale: string, ms: number): string {
  const unit = ms % hour ? 'minute' : 'hour'
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(
    ms / (unit === 'hour' ? hour : 60_000)
  )
}

export function AwaySetting() {
  const t = useTranslate()
  const locale = useIntlLocale()
  const id = useId()
  const [power, setPower] = useState<Extract<NodiaWorkspaceReply, { ok: true }>['power']>()
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string>()
  useEffect(() => {
    let stale = false
    // Nothing shows without an answer: an older Nodia, an older host and the web client give none.
    void window.api.ephemeralVm?.nodiaWorkspace?.({ method: 'power.get' }).then(
      (reply) => {
        if (!stale && reply?.ok && reply.power) {
          setPower(reply.power)
        }
      },
      () => {}
    )
    return () => {
      stale = true
    }
  }, [])
  if (!power) {
    return null
  }
  const save = async (awayMs: number) => {
    setSaving(true)
    const reply = await window.api.ephemeralVm
      .nodiaWorkspace({ method: 'power.set', awayMs })
      .catch((): NodiaWorkspaceReply => ({ ok: false }))
    setSaving(false)
    // A failed save leaves the value Nodia last confirmed.
    if (reply.ok && reply.power) {
      setPower(reply.power)
    }
    setProblem(reply.ok ? undefined : (reply.message ?? swapLabsString(t, 'nodiaPhoneFailed')))
  }
  return (
    <SettingsRow
      label={swapLabsString(t, 'luxorAway')}
      htmlFor={id}
      description={swapLabsString(t, 'luxorAwayDetail')}
      note={
        problem ? (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        ) : null
      }
      control={
        <Select
          value={String(power.awayMs)}
          disabled={saving}
          onValueChange={(value) => void save(Number(value))}
        >
          <SelectTrigger id={id} size="sm">
            <SelectValue>{awayTime(locale, power.awayMs)}</SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            {power.choices.map((ms) => (
              <SelectItem key={ms} value={String(ms)}>
                {awayTime(locale, ms)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  )
}
