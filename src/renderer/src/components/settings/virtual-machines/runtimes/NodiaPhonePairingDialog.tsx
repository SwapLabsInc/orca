import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type {
  NodiaPhonePolled,
  NodiaPhoneStarted
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-phone-access'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useTranslate } from '@/i18n/use-translate'
import { swapLabsString, type SwapLabsStringKey } from '@/swaplabs/swaplabs-strings'

const pollMs = 1500
const cancel = (invitation: string) =>
  void window.api.ephemeralVm.nodiaPhoneAccess({ action: 'cancel', invitation }).catch(() => {})

export function PairingQr({ qr, label }: { qr: NodiaPhoneStarted['qr']; label: string }) {
  // Scanners need dark modules on white in both themes, with a quiet border around them.
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`}
      shapeRendering="crispEdges"
      className="mx-auto size-64 rounded-lg bg-white text-black"
    >
      <path d={qr.path} fill="currentColor" />
    </svg>
  )
}

function Choice({ id, title, detail }: { id: string; title: string; detail?: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <RadioGroupItem value={id} id={`nodia-phone-${id}`} className="mt-0.5" />
      <div className="grid gap-0.5">
        <Label htmlFor={`nodia-phone-${id}`} variant="control">
          {title}
        </Label>
        {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
      </div>
    </div>
  )
}

type Choices = { include: 'all' | 'current'; open: boolean; relay: string; app: string }

export function PairingChoices({
  configured,
  busy,
  problem,
  onContinue
}: {
  configured: boolean
  busy: boolean
  problem?: ReactNode
  onContinue: (choices: Choices) => void
}) {
  const t = useTranslate()
  const s = (key: SwapLabsStringKey) => swapLabsString(t, key)
  const [choices, setChoices] = useState<Choices>({
    include: 'all',
    open: true,
    relay: '',
    app: ''
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onContinue(choices)
  }
  return (
    <form className="space-y-5" onSubmit={submit}>
      <fieldset className="space-y-2.5">
        <legend className="mb-2.5 text-sm font-medium">{s('nodiaPhoneIncludeTitle')}</legend>
        <RadioGroup
          value={choices.include}
          onValueChange={(value) =>
            setChoices({ ...choices, include: value === 'current' ? 'current' : 'all' })
          }
        >
          <Choice id="all" title={s('nodiaPhoneIncludeAll')} />
          <Choice id="current" title={s('nodiaPhoneIncludeCurrent')} />
        </RadioGroup>
      </fieldset>
      <fieldset className="space-y-2.5">
        <legend className="mb-2.5 text-sm font-medium">{s('nodiaPhoneOpenTitle')}</legend>
        <RadioGroup
          value={choices.open ? 'open' : 'list'}
          onValueChange={(value) => setChoices({ ...choices, open: value === 'open' })}
        >
          <Choice id="open" title={s('nodiaPhoneOpenYes')} detail={s('nodiaPhoneOpenYesDetail')} />
          <Choice id="list" title={s('nodiaPhoneOpenNo')} />
        </RadioGroup>
      </fieldset>
      {configured ? null : (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">{s('nodiaPhoneAddressDetail')}</p>
          {(['app', 'relay'] as const).map((field) => (
            <div key={field} className="space-y-1.5">
              <Label htmlFor={`nodia-phone-${field}`}>
                {s(field === 'app' ? 'nodiaPhoneApp' : 'nodiaPhoneRelay')}
              </Label>
              <Input
                id={`nodia-phone-${field}`}
                type="url"
                required
                placeholder={s('nodiaPhoneAddressExample')}
                value={choices[field]}
                onChange={(event) => setChoices({ ...choices, [field]: event.target.value })}
              />
            </div>
          ))}
        </div>
      )}
      {problem}
      <DialogFooter>
        <Button type="submit" disabled={busy}>
          {s('nodiaPhoneContinue')}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function PairingCode({ started }: { started: NodiaPhoneStarted }) {
  const t = useTranslate()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), 15_000)
    return () => clearTimeout(timer)
  }, [now])
  const minutes = Math.max(1, Math.ceil((started.expiresAt - now) / 60_000))
  const excluded = started.preview.filter((p) => p.state === 'excluded')
  return (
    <div className="space-y-4 text-center">
      <p className="text-sm">{swapLabsString(t, 'nodiaPhoneScanDetailShort')}</p>
      <PairingQr qr={started.qr} label={swapLabsString(t, 'nodiaPhoneQrLabel')} />
      <p className="text-sm text-muted-foreground">
        {swapLabsString(t, 'nodiaPhoneTyped')}{' '}
        <span className="font-mono text-foreground">{started.code}</span>
      </p>
      <p className="text-xs text-muted-foreground">
        {swapLabsString(t, 'nodiaPhoneExpires', { minutes })}
      </p>
      {excluded.length ? (
        <div className="max-h-28 overflow-y-auto text-left text-xs text-muted-foreground scrollbar-sleek">
          <p className="font-medium">{swapLabsString(t, 'nodiaPhoneExcluded')}</p>
          <ul>
            {excluded.map((p) => (
              <li key={p.workspace}>
                {p.label}
                {p.reason ? ` · ${p.reason}` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

export function PairingComparison({
  candidate,
  busy,
  onApprove,
  onReject
}: {
  candidate: NonNullable<NodiaPhonePolled['candidate']>
  busy: boolean
  onApprove: () => void
  onReject: () => void
}) {
  const t = useTranslate()
  const { label: name, platform, verification } = candidate
  return (
    <div className="space-y-4 text-center">
      <p className="text-sm">{swapLabsString(t, 'nodiaPhoneCompareDetail', { name, platform })}</p>
      <p className="font-mono text-4xl font-semibold tabular-nums" aria-live="polite">
        {verification.slice(0, 3)} {verification.slice(3)}
      </p>
      <p className="text-sm font-medium">{swapLabsString(t, 'nodiaPhoneCompare')}</p>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onReject}>
          {swapLabsString(t, 'nodiaPhoneMismatch')}
        </Button>
        <Button type="button" disabled={busy} onClick={onApprove}>
          {swapLabsString(t, 'nodiaPhoneMatch')}
        </Button>
      </DialogFooter>
    </div>
  )
}

type Step =
  | { name: 'choose'; problem?: string }
  | { name: 'code'; started: NodiaPhoneStarted; open: boolean; polled?: NodiaPhonePolled }
  | { name: 'done'; independentCopy: boolean }

export function NodiaPhonePairingDialog({
  configured,
  onClose
}: {
  configured: boolean
  onClose: () => void
}) {
  const t = useTranslate()
  const [step, setStep] = useState<Step>({ name: 'choose' })
  const [busy, setBusy] = useState(false)
  // The invitation to withdraw if this dialog goes away before a phone was approved.
  const active = useRef<string | undefined>(undefined)
  const invitation = step.name === 'code' ? step.started.invitation : undefined
  const failed = swapLabsString(t, 'nodiaPhoneFailed')

  useEffect(
    () => () => {
      if (active.current) {
        cancel(active.current)
      }
    },
    []
  )
  useEffect(() => {
    if (!invitation || busy) {
      return
    }
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const reply = await window.api.ephemeralVm
        .nodiaPhoneAccess({ action: 'poll', invitation })
        .catch(() => ({ ok: false as const }))
      if (stopped) {
        return
      }
      if (reply.ok && ['expired', 'cancelled', 'failed'].includes(reply.state)) {
        active.current = undefined
        setStep({ name: 'choose', problem: swapLabsString(t, 'nodiaPhoneEnded') })
        return
      }
      if (reply.ok) {
        setStep((current) => (current.name === 'code' ? { ...current, polled: reply } : current))
      }
      timer = setTimeout(() => void poll(), pollMs)
    }
    timer = setTimeout(() => void poll(), pollMs)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [invitation, busy, t])

  const start = async ({ include, open, relay, app }: Choices) => {
    setBusy(true)
    const origin = (value: string) => value.trim() || undefined
    const reply = await window.api.ephemeralVm
      .nodiaPhoneAccess({ action: 'start', include, relay: origin(relay), app: origin(app) })
      .catch(() => ({ ok: false as const, message: undefined }))
    setBusy(false)
    if (!reply.ok) {
      setStep({ name: 'choose', problem: reply.message ?? failed })
      return
    }
    active.current = reply.invitation
    setStep({ name: 'code', started: reply, open })
  }
  const approve = async () => {
    if (step.name !== 'code' || !step.polled?.candidate) {
      return
    }
    setBusy(true)
    const reply = await window.api.ephemeralVm
      .nodiaPhoneAccess({
        action: 'approve',
        invitation: step.started.invitation,
        verification: step.polled.candidate.verification,
        open: step.open
      })
      .catch(() => ({ ok: false as const, message: undefined }))
    if (reply.ok) {
      active.current = undefined
      setStep({ name: 'done', independentCopy: reply.independentCopy })
    } else {
      setStep({ name: 'choose', problem: reply.message ?? failed })
    }
    setBusy(false)
  }
  const reject = () => {
    if (active.current) {
      cancel(active.current)
    }
    active.current = undefined
    onClose()
  }

  const candidate = step.name === 'code' ? step.polled?.candidate : undefined
  const title =
    step.name === 'done'
      ? 'nodiaPhonePaired'
      : step.name === 'code' && !candidate
        ? 'nodiaPhoneScan'
        : 'nodiaPhonePair'
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent surface="security" scrollable>
        <DialogHeader>
          <DialogTitle>{swapLabsString(t, title)}</DialogTitle>
          {step.name === 'choose' ? (
            <DialogDescription>{swapLabsString(t, 'nodiaPhoneDescription')}</DialogDescription>
          ) : (
            <DialogDescription className="sr-only">
              {swapLabsString(t, 'nodiaPhoneDescription')}
            </DialogDescription>
          )}
        </DialogHeader>
        {step.name === 'choose' ? (
          <PairingChoices
            configured={configured}
            busy={busy}
            onContinue={(choices) => void start(choices)}
            problem={
              step.problem ? (
                <p role="alert" className="text-sm text-destructive">
                  {step.problem}
                </p>
              ) : undefined
            }
          />
        ) : step.name === 'done' ? (
          <div className="space-y-4">
            <p className="text-sm">
              {swapLabsString(
                t,
                step.independentCopy ? 'nodiaPhonePairedCopy' : 'nodiaPhonePairedNoCopy'
              )}
            </p>
            <p className="text-sm text-muted-foreground">
              {swapLabsString(t, 'nodiaPhoneSessions')}
            </p>
            <DialogFooter>
              <Button type="button" onClick={onClose}>
                {swapLabsString(t, 'nodiaPhoneDone')}
              </Button>
            </DialogFooter>
          </div>
        ) : candidate ? (
          <PairingComparison
            candidate={candidate}
            busy={busy}
            onApprove={() => void approve()}
            onReject={reject}
          />
        ) : (
          <PairingCode started={step.started} />
        )}
      </DialogContent>
    </Dialog>
  )
}
