import { useEffect, useRef, useState } from 'react'
import type {
  NodiaPhoneAccessApi,
  NodiaPhonePolled,
  NodiaPhoneStarted
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-phone-access'
import { Button } from '@/components/ui/button'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { swapLabsString, type SwapLabsStringKey } from '@/swaplabs/swaplabs-strings'

const pollMs = 1500
type Step =
  | { name: 'waiting'; for: 'nodiaPhoneStarting' | 'nodiaPhonePairing' }
  | { name: 'code'; started: NodiaPhoneStarted; polled?: NodiaPhonePolled }
  | { name: 'failed'; code?: string; message?: string }
  | { name: 'done'; independentCopy: boolean }
// A call that threw is a failure without a sentence from Nodia.
const ask: NodiaPhoneAccessApi = (request) =>
  window.api.ephemeralVm.nodiaPhoneAccess(request).catch(() => ({ ok: false }))
const cancel = (invitation: string) => void ask({ action: 'cancel', invitation })

export function NodiaPhonePairingDialog({
  onClose,
  onPaired
}: {
  onClose: () => void
  /** A phone was approved, or may have been. This can come after the dialog was closed. */
  onPaired: () => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const s = (key: SwapLabsStringKey) => swapLabsString(t, key)
  const [step, setStep] = useState<Step>({ name: 'waiting', for: 'nodiaPhoneStarting' })
  // The invitation to withdraw if this dialog goes away before Approve was pressed.
  const active = useRef<string | undefined>(undefined)
  const { invitation, expiresAt } = step.name === 'code' ? step.started : {}

  useEffect(() => {
    let closed = false
    void ask({ action: 'start' }).then((reply) => {
      if (closed) {
        // Closed while it was starting: only now is there an invitation to withdraw.
        return reply.ok ? cancel(reply.invitation) : undefined
      }
      active.current = reply.ok ? reply.invitation : undefined
      setStep(reply.ok ? { name: 'code', started: reply } : { name: 'failed', ...reply })
    })
    return () => {
      closed = true
      if (active.current) {
        cancel(active.current)
      }
    }
  }, [])
  useEffect(() => {
    if (!invitation || !expiresAt) {
      return
    }
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const reply = await ask({ action: 'poll', invitation })
      if (stopped) {
        return
      }
      // Nodia's pairing process can be gone, and then it never reports the expiry itself.
      const gone = !reply.ok && reply.code === 'invitation'
      const over = reply.ok && ['expired', 'cancelled', 'failed'].includes(reply.state)
      if (gone || over || Date.now() >= expiresAt) {
        // Past the expiry Nodia may still hold it open: its timer stands still while this computer sleeps.
        if (!gone && !over) {
          cancel(invitation)
        }
        active.current = undefined
        const message = (gone && reply.message) || swapLabsString(t, 'nodiaPhoneEnded')
        setStep({ name: 'failed', message })
        return
      }
      if (reply.ok) {
        setStep((current) => (current.name === 'code' ? { ...current, polled: reply } : current))
      }
      // Any other failed poll is tried again until the invitation expires.
      timer = setTimeout(() => void poll(), pollMs)
    }
    timer = setTimeout(() => void poll(), pollMs)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [invitation, expiresAt, t])

  const approve = async (invitation: string, verification: string) => {
    // Leaving the comparison stops the polling and takes both buttons away.
    setStep({ name: 'waiting', for: 'nodiaPhonePairing' })
    // From here closing must not cancel: the approval may already have given the phone access.
    active.current = undefined
    const reply = await ask({ action: 'approve', invitation, verification })
    onPaired()
    setStep(reply.ok ? { name: 'done', ...reply } : { name: 'failed', ...reply })
  }

  const candidate = step.name === 'code' ? step.polled?.candidate : undefined
  const excluded =
    step.name === 'code' ? step.started.preview.filter((p) => p.state === 'excluded') : undefined
  const needsWorkspace = step.name === 'failed' && step.code === 'needs_workspace'
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent surface="security" scrollable>
        <DialogHeader>
          <DialogTitle>
            {s(step.name === 'done' ? 'nodiaPhonePaired' : 'nodiaPhonePair')}
          </DialogTitle>
          <DialogDescription className="sr-only">{s('nodiaPhoneDescription')}</DialogDescription>
        </DialogHeader>
        {step.name === 'waiting' ? (
          <DelayedLoadingStatus label={s(step.for)} />
        ) : step.name === 'failed' ? (
          <p role="alert" className={needsWorkspace ? 'text-sm' : 'text-sm text-destructive'}>
            {needsWorkspace
              ? s('nodiaPhoneNeedsWorkspace')
              : (step.message ?? s('nodiaPhoneFailed'))}
          </p>
        ) : step.name === 'done' ? (
          <div className="space-y-4">
            <p className="text-sm">
              {s(step.independentCopy ? 'nodiaPhonePairedCopy' : 'nodiaPhonePairedNoCopy')}
            </p>
            <p className="text-sm text-muted-foreground">{s('nodiaPhoneSessions')}</p>
            <DialogFooter>
              <Button type="button" onClick={onClose}>
                {s('nodiaPhoneDone')}
              </Button>
            </DialogFooter>
          </div>
        ) : candidate ? (
          <div className="space-y-4 text-center">
            <p className="text-sm">
              {swapLabsString(t, 'nodiaPhoneCompareDetail', {
                name: candidate.label,
                platform: candidate.platform
              })}
            </p>
            <p className="font-mono text-4xl font-semibold tabular-nums" aria-live="polite">
              {candidate.verification.slice(0, 3)} {candidate.verification.slice(3)}
            </p>
            <p className="text-sm font-medium">{s('nodiaPhoneCompare')}</p>
            {/* Approving accepts shell access, so this stays next to the button that does it. */}
            <p className="text-left text-sm">{s('nodiaPhoneAllows')}</p>
            <DialogFooter>
              {/* Closing withdraws the invitation. */}
              <Button type="button" variant="outline" onClick={onClose}>
                {s('nodiaPhoneMismatch')}
              </Button>
              <Button
                type="button"
                onClick={() => void approve(step.started.invitation, candidate.verification)}
              >
                {s('nodiaPhoneMatch')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 text-center">
            <p className="text-sm">{s('nodiaPhoneScanDetailShort')}</p>
            {/* Scanners need dark modules on white in both themes, with a quiet border around them. */}
            <svg
              role="img"
              aria-label={s('nodiaPhoneQrLabel')}
              viewBox={`-4 -4 ${step.started.qr.size + 8} ${step.started.qr.size + 8}`}
              shapeRendering="crispEdges"
              className="mx-auto size-64 max-w-full rounded-lg bg-white text-black"
            >
              <path d={step.started.qr.path} fill="currentColor" />
            </svg>
            <p className="text-xs text-muted-foreground">
              {swapLabsString(t, 'nodiaPhoneExpires', {
                time: new Date(step.started.expiresAt).toLocaleTimeString(locale, {
                  timeStyle: 'short'
                })
              })}
            </p>
            {excluded?.length ? (
              <div className="max-h-28 overflow-y-auto text-left text-xs text-muted-foreground scrollbar-sleek">
                <p className="font-medium">{s('nodiaPhoneExcluded')}</p>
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
        )}
      </DialogContent>
    </Dialog>
  )
}
