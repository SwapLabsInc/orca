import { useEffect, useId, useRef, useState } from 'react'
import type { NodiaWorkspaceReply } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-workspace'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { awayTime } from '@/components/new-workspace/setup/NodiaLaunchSummary'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import { SettingsRow } from '../../form-controls/SettingsFormControls'

export function AwaySetting() {
  const t = useTranslate()
  const locale = useIntlLocale()
  const id = useId()
  const [power, setPower] = useState<Extract<NodiaWorkspaceReply, { ok: true }>['power']>()
  // The time being saved. Disabling the select meanwhile would drop keyboard focus.
  const [saving, setSaving] = useState<number>()
  const wanted = useRef<number | undefined>(undefined)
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
  const save = async (choice: number) => {
    const running = wanted.current !== undefined
    wanted.current = choice
    setSaving(choice)
    if (running) {
      // The save that is running sends this choice when it has its answer.
      return
    }
    let reply: NodiaWorkspaceReply
    let awayMs: number
    do {
      awayMs = wanted.current
      reply = await window.api.ephemeralVm
        .nodiaWorkspace({ method: 'power.set', awayMs })
        .catch((): NodiaWorkspaceReply => ({ ok: false }))
      // A failed save leaves the value Nodia last confirmed.
      if (reply.ok && reply.power) {
        setPower(reply.power)
      }
    } while (wanted.current !== awayMs)
    wanted.current = undefined
    setSaving(undefined)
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
          value={String(saving ?? power.awayMs)}
          onValueChange={(value) => void save(Number(value))}
        >
          <SelectTrigger id={id} size="sm">
            <SelectValue>{awayTime(locale, saving ?? power.awayMs)}</SelectValue>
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
