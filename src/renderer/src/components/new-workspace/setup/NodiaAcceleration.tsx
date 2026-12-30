import { useEffect, useId, useRef, useState } from 'react'
import type { NodiaStatus } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-setup'
import { useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'

type Choice = NonNullable<NonNullable<NodiaStatus['launch']>['acceleration']>

export function AccelerationSettings() {
  const t = useTranslate()
  const [choice, setChoice] = useState<Choice>()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const version = useRef(0)
  const description = useId()
  useEffect(() => {
    let active = true
    const api = window.api.ephemeralVm
    if (!api?.nodiaSetup) {
      return
    }
    void api
      .nodiaSetup({ action: 'status' })
      .then((result) => {
        if (active && 'status' in result) {
          setChoice(result.status.launch?.acceleration)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])
  if (!choice) {
    return null
  }
  const update = async (enabled?: boolean) => {
    const current = ++version.current
    setSaving(true)
    const result = await window.api.ephemeralVm
      .nodiaSetup(
        enabled === undefined
          ? { action: 'status' }
          : { action: 'acceleration', revision: choice.revision, acceptProxyAndCharges: enabled }
      )
      .catch(() => null)
    if (current !== version.current) {
      return
    }
    const next = result && 'status' in result ? result.status.launch?.acceleration : undefined
    if (next) {
      setChoice(next)
    }
    setFailed(!next || (enabled !== undefined && next.enabled !== enabled))
    setSaving(false)
  }
  return (
    <div className="space-y-2">
      <div className="flex max-w-3xl items-start justify-between gap-4">
        <div id={description} className="min-w-0 space-y-1">
          <Label>{swapLabsString(t, 'luxorAcceleration')}</Label>
          <p className="text-xs text-muted-foreground">
            {swapLabsString(t, 'luxorAccelerationProxy')}
          </p>
          <p className="text-xs text-muted-foreground">
            {swapLabsString(t, 'luxorAccelerationCache')}
          </p>
        </div>
        <Switch
          aria-label={swapLabsString(t, 'luxorAcceleration')}
          aria-describedby={description}
          checked={choice.enabled === true}
          pending={saving ? 'saving' : undefined}
          disabled={saving || failed}
          onCheckedChange={(value) => void update(value)}
        />
      </div>
      {failed && (
        <div className="flex items-center gap-2 text-xs text-destructive" role="alert">
          {swapLabsString(t, 'luxorAccelerationFailed')}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => void update()}
          >
            {swapLabsString(t, 'luxorCheckAgain')}
          </Button>
        </div>
      )}
    </div>
  )
}
