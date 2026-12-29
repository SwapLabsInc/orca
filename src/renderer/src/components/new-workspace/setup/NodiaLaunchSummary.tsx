// @protected-copy
import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { useNodiaSetup } from './use-nodia-setup'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

type SetupProps = { setup: ReturnType<typeof useNodiaSetup> }

export function LaunchSummary({ setup }: SetupProps) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { plan } = setup
  if (!plan) {
    return null
  }
  if (plan.relayUpdate) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <p>
          {t(
            'nodia.relayUpdate',
            'Restart AgentBox to enable branch discovery and publishing from worktrees. This briefly disconnects hub users.'
          )}
        </p>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!!setup.pending}
          onClick={() =>
            void setup.run({
              action: 'updateRelay',
              approval: plan.approval,
              acceptDisconnect: true
            })
          }
        >
          {setup.pending === 'updateRelay'
            ? t('nodia.relayUpdating', 'Restarting…')
            : t('nodia.relayRestart', 'Restart AgentBox')}
        </Button>
      </div>
    )
  }
  if (plan.issue) {
    return (
      <div className="flex items-center gap-2 text-xs text-destructive" role="alert">
        {plan.issue === 'quota'
          ? t(
              'nodia.quotaBlocked',
              'No VM size fits your current Luxor capacity. Pause a VM or review your limits.'
            )
          : t(
              'nodia.baseBlocked',
              'This Luxor account does not offer the base image AgentBox requires.'
            )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!!setup.pending}
          onClick={() => void setup.run({ action: 'status' })}
        >
          {t('nodia.refreshLaunch', 'Refresh capacity')}
        </Button>
      </div>
    )
  }
  return (
    <div className="w-full space-y-1 text-xs text-muted-foreground">
      <p>
        {t('nodia.launchInfo', 'Create starts a billable VM at the selected rate.')}{' '}
        {plan.image.kind === 'prebuilt' &&
          t('nodia.useRelease', 'Create uses the prebuilt Nodia image.')}
      </p>
      {plan.network !== 'observed' && (
        <p>
          {plan.network === 'restricted'
            ? t(
                'nodia.restricted',
                'Luxor reports restricted networking. Git or agent connections may fail.'
              )
            : t('nodia.unknownNetwork', 'Luxor has not confirmed network access for this VM.')}
        </p>
      )}
      {plan.accessScope && !setup.pending && <AccountSharing setup={setup} />}
      {setup.needsConsent && (
        <label className="flex items-start gap-2 text-foreground">
          <Checkbox
            checked={setup.approved}
            disabled={!!setup.pending}
            onCheckedChange={(v) => setup.approve(v === true)}
          />
          <span>
            {plan.install &&
              t(
                'nodia.allowSetup',
                'Allow AgentBox and the Luxor provider to access local files and credentials.'
              )}{' '}
            {plan.image.kind === 'build' &&
              t(
                'nodia.allowBake',
                'Allow a paid image build and snapshot storage. The image includes local agent settings and plugins.'
              )}
            {plan.image.kind === 'recover' &&
              t(
                'nodia.allowReuse',
                'I trust this AgentBox image from my Luxor workspace and its saved settings ({{id}}, {{date}}).',
                {
                  id: plan.image.id,
                  date: new Date(plan.image.createdAt).toLocaleString(locale)
                }
              )}
          </span>
        </label>
      )}
    </div>
  )
}

function AccountSharing({ setup }: SetupProps) {
  const t = useTranslate()
  const { access, canRemember, setAccess } = setup
  if (!access) {
    return (
      <div className="flex items-center gap-2">
        <p role="alert">
          {t(
            'nodia.access.unavailable',
            'Could not load account preferences. This VM will start without shared logins.'
          )}
        </p>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => void setup.run({ action: 'status' })}
        >
          {t('nodia.retry', 'Check again')}
        </Button>
      </div>
    )
  }
  return (
    <fieldset className="space-y-1">
      <legend className="text-foreground">
        {t('nodia.access.title', 'Use selected Orca accounts in this VM')}
      </legend>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-foreground">
        {(['claude', 'codex'] as const).map((agent) => (
          <label key={agent} className="flex items-center gap-2">
            <Checkbox
              checked={access[agent]}
              onCheckedChange={(checked) => setAccess(agent, checked === true)}
            />
            {agent === 'claude'
              ? t('nodia.access.claude', 'Claude Code')
              : t('nodia.access.codex', 'Codex')}
          </label>
        ))}
        {canRemember && (access.claude || access.codex) && (
          <label className="flex items-center gap-2">
            <Checkbox
              checked={access.remember}
              onCheckedChange={(checked) => setAccess('remember', checked === true)}
            />
            {t('nodia.access.remember', 'Remember for this trusted project on Luxor')}
          </label>
        )}
      </div>
      <p>
        {t(
          'nodia.access.warning',
          'Code in the VM can use shared logins until they expire. Private checkpoints can retain them. Orca keeps refresh tokens on this computer.'
        )}
      </p>
    </fieldset>
  )
}

export function NodiaSizePicker({ setup }: SetupProps) {
  const t = useTranslate()
  const labels = new Map([
    ['small', t('nodia.small', 'Small')],
    ['medium', t('nodia.medium', 'Medium')],
    ['large', t('nodia.large', 'Large')]
  ])
  const options = (setup.sizes ?? []).map((size) => ({
    id: size.id,
    label: labels.get(size.id) ?? size.id,
    cpu: size.cpu,
    ram: size.memoryGb,
    disk: size.diskGb,
    rate: size.hourlyUsd.toFixed(2)
  }))
  const selected = options.find((option) => option.id === setup.size)
  if (!selected) {
    return null
  }
  return (
    <Select
      value={setup.size}
      disabled={!!setup.pending}
      onValueChange={(value) => {
        if (options.some((option) => option.id === value)) {
          setup.setSize(value)
        }
      }}
    >
      <SelectTrigger size="sm" density="compact" aria-label={t('nodia.size', 'Tenki VM size')}>
        <SelectValue>
          {t('nodia.sizeEstimate', '{{label}} · ~${{rate}}/hr', {
            label: selected.label,
            rate: selected.rate
          })}
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {options.map((size) => (
          <SelectItem key={size.id} value={size.id}>
            {t(
              'nodia.sizeOption',
              '{{label}} · {{cpu}} vCPU · {{ram}} GB RAM · {{disk}} GB disk · ~${{rate}}/hr',
              size
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
