import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import type { useNodiaSetup } from './use-nodia-setup'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

const hour = 3_600_000
/** "15 minutes" or "4 hours", in the person's language. */
export function awayTime(locale: string, ms: number): string {
  const unit = ms % hour ? 'minute' : 'hour'
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(
    ms / (unit === 'hour' ? hour : 60_000)
  )
}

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
        <p>{swapLabsString(t, 'luxorRelayUpdate')}</p>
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
          {swapLabsString(
            t,
            setup.pending === 'updateRelay' ? 'luxorRelayRestarting' : 'luxorRelayRestart'
          )}
        </Button>
      </div>
    )
  }
  if (plan.issue) {
    return (
      <div className="flex items-center gap-2 text-xs text-destructive" role="alert">
        {swapLabsString(t, plan.issue === 'quota' ? 'luxorQuotaBlocked' : 'luxorBaseBlocked')}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!!setup.pending}
          onClick={() => void setup.run({ action: 'status' })}
        >
          {swapLabsString(t, 'luxorRefreshCapacity')}
        </Button>
      </div>
    )
  }
  return (
    <div className="w-full space-y-1 text-xs text-muted-foreground">
      <p>
        {swapLabsString(t, 'luxorLaunchInfo')}{' '}
        {setup.awayMs &&
          `${swapLabsString(t, 'luxorLaunchAway', { time: awayTime(locale, setup.awayMs) })} `}
        {plan.image.kind === 'prebuilt' && swapLabsString(t, 'luxorPrebuilt')}
      </p>
      {plan.network !== 'observed' && (
        <p>
          {swapLabsString(
            t,
            plan.network === 'restricted' ? 'luxorRestricted' : 'luxorUnknownNetwork'
          )}
        </p>
      )}
      {plan.accessScope && !setup.pending && <LoginSharing setup={setup} />}
      {setup.needsConsent && (
        <label className="flex items-start gap-2 text-foreground">
          <Checkbox
            checked={setup.approved}
            disabled={!!setup.pending}
            onCheckedChange={(v) => setup.approve(v === true)}
          />
          <span>
            {plan.install && swapLabsString(t, 'luxorAllowSetup')}{' '}
            {plan.image.kind === 'build' && swapLabsString(t, 'luxorAllowBake')}
            {plan.image.kind === 'recover' &&
              swapLabsString(t, 'luxorAllowReuse', {
                id: plan.image.id,
                date: new Date(plan.image.createdAt).toLocaleString(locale)
              })}
          </span>
        </label>
      )}
    </div>
  )
}

function LoginSharing({ setup }: SetupProps) {
  const t = useTranslate()
  const { access } = setup
  if (!access) {
    return (
      <div className="flex items-center gap-2">
        <p role="alert">{swapLabsString(t, 'luxorLoginsUnavailable')}</p>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => void setup.run({ action: 'status' })}
        >
          {swapLabsString(t, 'luxorCheckAgain')}
        </Button>
      </div>
    )
  }
  return (
    <label className="flex items-start gap-2">
      <Checkbox
        checked={access.share}
        onCheckedChange={(checked) => setup.setShare(checked === true)}
      />
      <span>
        <span className="block text-foreground">{swapLabsString(t, 'luxorUseLogins')}</span>
        {swapLabsString(t, 'luxorUseLoginsDetail')}
      </span>
    </label>
  )
}

export function NodiaSizePicker({ setup }: SetupProps) {
  const t = useTranslate()
  const money = new Intl.NumberFormat(useIntlLocale(), { style: 'currency', currency: 'USD' })
  const options = (setup.sizes ?? []).map((size) => ({
    id: size.id,
    label:
      size.id === 'small'
        ? swapLabsString(t, 'luxorSmall')
        : size.id === 'medium'
          ? swapLabsString(t, 'luxorMedium')
          : size.id === 'large'
            ? swapLabsString(t, 'luxorLarge')
            : size.id,
    cpu: size.cpu,
    ram: size.memoryGb,
    disk: size.diskGb,
    rate: money.format(size.hourlyUsd)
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
      <SelectTrigger size="sm" density="compact" aria-label={swapLabsString(t, 'luxorSize')}>
        <SelectValue>
          {swapLabsString(t, 'luxorSizeEstimate', { label: selected.label, rate: selected.rate })}
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {options.map((size) => (
          <SelectItem key={size.id} value={size.id}>
            {swapLabsString(t, 'luxorSizeOption', size)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
