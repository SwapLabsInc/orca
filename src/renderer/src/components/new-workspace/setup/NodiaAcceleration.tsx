// @protected-copy
import { useEffect, useId, useRef, useState } from 'react'
import type { NodiaStatus } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-setup'
import { useTranslate } from '@/i18n/use-translate'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'

type Choice = NonNullable<NonNullable<NodiaStatus['launch']>['acceleration']>

export function AccelerationNotice({ control }: { control?: React.ReactNode }) {
  const t = useTranslate()
  return (
    <div className="flex max-w-3xl items-start justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <Label>{t('nodia.acceleration', 'Accelerated Luxor workspaces')}</Label>
        <p className="text-xs text-muted-foreground">
          {t(
            'nodia.proxyConsent',
            'For GitHub projects on this computer, Luxor can proxy HTTPS during the session. Nodia shares your Git credential with Luxor for cloning and revokes the grant after checkout.'
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {t(
            'nodia.cacheConsent',
            'After two launches, Nodia can store private code and trusted project dependencies in your Luxor workspace. Members with access can read this data. Builder and storage charges apply. Snapshots expire after seven days without use.'
          )}
        </p>
      </div>
      {control}
    </div>
  )
}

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
      <div id={description}>
        <AccelerationNotice
          control={
            <Switch
              aria-label={t('nodia.acceleration', 'Accelerated Luxor workspaces')}
              aria-describedby={description}
              checked={choice.enabled === true}
              pending={saving ? 'saving' : undefined}
              disabled={saving || failed}
              onCheckedChange={(value) => void update(value)}
            />
          }
        />
      </div>
      {failed && (
        <div className="flex items-center gap-2 text-xs text-destructive" role="alert">
          {t(
            'nodia.accelerationFailed',
            'Could not confirm the acceleration setting. Refresh before trying again.'
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => void update()}
          >
            {t('nodia.retry', 'Check again')}
          </Button>
        </div>
      )}
    </div>
  )
}
