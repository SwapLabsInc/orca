import { useEffect, useId, useRef, useState } from 'react'
import type {
  NodiaFailure,
  NodiaResults,
  NodiaSetting
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import { SettingsRow } from '../../form-controls/SettingsFormControls'

type Listed = NodiaResults['settings.list']
const ask = (request: { method: 'settings.list' | 'settings.set'; [field: string]: unknown }) =>
  window.api.ephemeralVm
    .nodia(request)
    .catch((): NodiaFailure => ({ ok: false, error: { code: 'failed' } }))

/** The settings Nodia offers. Orca shows whatever is listed and knows none of them by name. */
export function useNodiaSettings() {
  const [listed, setListed] = useState<Listed>()
  useEffect(() => {
    let stale = false
    // Nothing shows without an answer: an older host and the web client give none.
    void window.api.ephemeralVm?.nodia?.({ method: 'settings.list' }).then(
      (reply) => {
        if (!stale && reply?.ok) {
          setListed(reply.result)
        }
      },
      () => {}
    )
    return () => {
      stale = true
    }
  }, [])
  return { listed, setListed }
}

/** Nodia's settings, under whatever it says is wrong with them. */
export function NodiaSettingRows({
  listed,
  onListed
}: {
  listed?: Listed
  onListed: (listed: Listed) => void
}) {
  return (
    <>
      {listed?.problem && (
        <p role="alert" className="py-3 text-xs text-destructive">
          {listed.problem}
        </p>
      )}
      {listed?.settings.map((setting) => (
        <NodiaSettingRow key={setting.id} setting={setting} onListed={onListed} />
      ))}
    </>
  )
}

function NodiaSettingRow({
  setting,
  onListed
}: {
  setting: NodiaSetting
  onListed: (listed: Listed) => void
}) {
  const t = useTranslate()
  const id = useId()
  // The paragraphs say what saving a value accepts, so the control is described by them.
  const detail = `${id}-detail`
  // The value being saved. Disabling the control meanwhile would drop keyboard focus.
  const [saving, setSaving] = useState<string>()
  const wanted = useRef<string | undefined>(undefined)
  const [problem, setProblem] = useState<string>()
  const save = async (choice: string) => {
    const running = wanted.current !== undefined
    wanted.current = choice
    setSaving(choice)
    if (running) {
      // The save that is running sends this choice when it has its answer.
      return
    }
    let { revision } = setting
    let failure: string | undefined
    let value: string
    do {
      value = wanted.current
      // The row shows `detail`, which says what `accept` accepts.
      let reply = await ask({
        method: 'settings.set',
        id: setting.id,
        value,
        revision,
        accept: true
      })
      failure = reply.ok
        ? undefined
        : (reply.error.remediation ?? swapLabsString(t, 'nodiaPhoneFailed'))
      if (!reply.ok) {
        // A failed save leaves the value Nodia last confirmed, read again for its revision.
        reply = await ask({ method: 'settings.list' })
      }
      if (reply.ok) {
        onListed(reply.result)
        revision =
          reply.result.settings.find((item) => item.id === setting.id)?.revision ?? revision
      }
    } while (wanted.current !== value)
    wanted.current = undefined
    setSaving(undefined)
    setProblem(failure)
  }
  const value = saving ?? setting.value
  const toggle =
    setting.choices.length === 2 &&
    setting.choices.every((choice) => choice.value === 'on' || choice.value === 'off')
  return (
    <SettingsRow
      label={setting.label}
      htmlFor={id}
      descriptionId={detail}
      description={setting.detail.map((paragraph) => (
        <span key={paragraph} className="block">
          {paragraph}
        </span>
      ))}
      note={
        problem ? (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        ) : null
      }
      control={
        toggle ? (
          <Switch
            id={id}
            aria-describedby={detail}
            checked={value === 'on'}
            pending={saving === undefined ? undefined : 'saving'}
            onCheckedChange={(checked) => void save(checked ? 'on' : 'off')}
          />
        ) : (
          <Select value={value} onValueChange={(next) => void save(next)}>
            <SelectTrigger id={id} size="sm" aria-describedby={detail}>
              {/* A damaged file leaves nothing chosen. Choosing repairs it. */}
              <SelectValue placeholder={swapLabsString(t, 'luxorChoose')}>
                {setting.choices.find((choice) => choice.value === value)?.label ?? value}
              </SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" align="end">
              {setting.choices.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      }
    />
  )
}
