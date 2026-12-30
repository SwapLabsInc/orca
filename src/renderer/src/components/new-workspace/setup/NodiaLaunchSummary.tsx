import { Checkbox } from '@/components/ui/checkbox'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import type { useNodiaSetup } from './use-nodia-setup'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

type SetupProps = { setup: ReturnType<typeof useNodiaSetup> }

/** What Nodia says about the VM that Create would start. The sentences are Nodia's own. */
export function LaunchSummary({ setup }: SetupProps) {
  const { plan } = setup
  if (!plan) {
    return null
  }
  if (plan.blocked) {
    const { text, label, method } = plan.blocked
    // Restarting fixes it from here. A fresh look only helps once something else has changed.
    const fixable = method === 'setup.updateRelay'
    return (
      <div
        className={`flex items-center gap-2 text-xs ${fixable ? 'text-muted-foreground' : 'text-destructive'}`}
        role={fixable ? undefined : 'alert'}
      >
        <p>{text}</p>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!!setup.pending}
          onClick={() =>
            void setup.run(
              fixable ? { method, approval: plan.approval, acceptDisconnect: true } : { method }
            )
          }
        >
          {label}
        </Button>
      </div>
    )
  }
  return (
    <div className="w-full space-y-1 text-xs text-muted-foreground">
      {plan.notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
      {plan.accessScope && !setup.pending && <LoginSharing setup={setup} />}
      {plan.consent && (
        <label className="flex items-start gap-2 text-foreground">
          <Checkbox
            checked={setup.approved}
            disabled={!!setup.pending}
            onCheckedChange={(v) => setup.approve(v === true)}
          />
          <span>{plan.consent}</span>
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
          onClick={() => void setup.run({ method: 'setup.status' })}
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
  const sizes = setup.sizes ?? []
  const selected = sizes.find((size) => size.id === setup.size)
  if (!selected) {
    return null
  }
  return (
    <Select
      value={selected.id}
      disabled={!!setup.pending}
      onValueChange={(value) => {
        if (sizes.some((size) => size.id === value)) {
          setup.setSize(value)
        }
      }}
    >
      <SelectTrigger size="sm" density="compact" aria-label={swapLabsString(t, 'luxorSize')}>
        <SelectValue>{selected.label}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {sizes.map((size) => (
          <SelectItem key={size.id} value={size.id}>
            {size.summary}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
