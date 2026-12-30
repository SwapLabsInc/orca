import { LaunchSummary, NodiaSizePicker } from './NodiaLaunchSummary'
import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import type {
  NodiaResult,
  NodiaStatus
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-setup'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import type { useNodiaSetup } from './use-nodia-setup'

type SetupProps = { setup: ReturnType<typeof useNodiaSetup> }

// Nodia words its own failures. Orca only names what kept Nodia from answering.
function failureText(t: Translate, failure: Extract<NodiaResult, { error: string }>) {
  return (
    failure.remediation ??
    swapLabsString(
      t,
      failure.error === 'missing'
        ? 'luxorMissing'
        : failure.error === 'platform'
          ? 'luxorPlatform'
          : failure.error === 'busy'
            ? 'luxorBusy'
            : 'luxorNoAnswer'
    )
  )
}

export default function NodiaSetup({ setup: nodia }: SetupProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-2">
      {nodia.ready && <NodiaSizePicker setup={nodia} />}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!!nodia.pending}
        onClick={() => nodia.setOpen(true)}
      >
        {swapLabsString(
          t,
          nodia.pending ? 'luxorChecking' : nodia.plan ? 'luxorReview' : 'luxorSetUp'
        )}
      </Button>

      {nodia.plan && <LaunchSummary setup={nodia} />}
      {nodia.open && <NodiaSetupDialog setup={nodia} />}
    </div>
  )
}

export function NodiaSetupDialog({ setup }: SetupProps): React.JSX.Element {
  const t = useTranslate()
  const [signingOut, setSigningOut] = useState(false)
  const { result, pending, plan, run } = setup
  const busy = Boolean(pending)
  const status = result && 'status' in result ? result.status : undefined
  const failure = result && 'error' in result ? result : undefined
  const onSubmit = (): void => {
    if (busy) {
      return
    }
    if (signingOut) {
      setSigningOut(false)
      void run({ action: 'logout' })
    } else if (plan) {
      setup.setOpen(false)
    } else {
      void run({ action: 'status' })
    }
  }
  const label = swapLabsString(
    t,
    signingOut ? 'luxorSignOutConfirm' : plan ? 'luxorDone' : 'luxorCheckAgain'
  )
  return (
    <Dialog open={setup.open} onOpenChange={setup.setOpen}>
      <DialogContent size="form" surface="security" scrollable>
        <DialogHeader>
          <DialogTitle>{swapLabsString(t, 'luxorSetupTitle')}</DialogTitle>
          <DialogDescription>{swapLabsString(t, 'luxorSetupDescription')}</DialogDescription>
        </DialogHeader>
        {status?.nextAction === 'login' && !signingOut ? (
          <LuxorLogin setup={setup} status={status} />
        ) : (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onSubmit()
            }}
          >
            {signingOut ? (
              <p className="text-sm">{swapLabsString(t, 'luxorSignOutWarning')}</p>
            ) : plan ? (
              <LaunchSummary setup={setup} />
            ) : (
              (failure || status) && (
                <p role="alert" className="text-sm text-destructive">
                  {failure
                    ? failureText(t, failure)
                    : (status?.remediation ?? swapLabsString(t, 'luxorNotReady'))}
                </p>
              )
            )}
            {pending && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                {swapLabsString(t, pending === 'logout' ? 'luxorSigningOut' : 'luxorCheckingSetup')}
              </p>
            )}
            <DialogFooter
              start={
                status?.canLogout && !signingOut ? (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setSigningOut(true)}
                  >
                    {swapLabsString(t, 'luxorSignOut')}
                  </Button>
                ) : undefined
              }
            >
              {(!plan || signingOut) && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => (signingOut ? setSigningOut(false) : setup.setOpen(false))}
                >
                  {swapLabsString(t, 'luxorCancel')}
                </Button>
              )}
              <Button
                key={label}
                type="submit"
                disabled={busy}
                variant={signingOut ? 'destructive' : 'default'}
              >
                {label}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function LuxorLogin({ setup, status }: SetupProps & { status: NodiaStatus }) {
  const t = useTranslate()
  const [useKey, setManual] = useState(false)
  const manual = !status.capabilities.browserLogin || useKey
  const input = useRef<HTMLInputElement>(null)
  const busy = Boolean(setup.pending)
  const disconnect = status.disconnectRequired
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (busy) {
          return
        }
        const token = manual ? input.current?.value.trim() : undefined
        if (manual && !token) {
          return
        }
        if (input.current) {
          input.current.value = ''
        }
        void setup.run({ action: 'login', id: createNonSecureContextUuid(), token, disconnect })
      }}
    >
      {status.reauthRequired && <p className="text-sm">{swapLabsString(t, 'luxorExpired')}</p>}
      {disconnect && <p className="text-sm">{swapLabsString(t, 'luxorLoginDisconnect')}</p>}
      {!manual && (
        <p className="text-sm text-muted-foreground">{swapLabsString(t, 'luxorBrowserInfo')}</p>
      )}
      {manual && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="nodia-key" className="text-sm font-medium">
              {swapLabsString(t, 'luxorApiKey')}
            </label>
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() =>
                openAppHttpLink('https://app.luxor.ai', {
                  destination: 'system',
                  localSource: true
                })
              }
            >
              {swapLabsString(t, 'luxorOpenDashboard')}
            </Button>
          </div>
          <Input
            id="nodia-key"
            ref={input}
            type="password"
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={520}
            disabled={busy}
          />
          <p className="text-xs text-muted-foreground">{swapLabsString(t, 'luxorKeySecure')}</p>
        </div>
      )}

      {setup.loginError && (
        <p role="alert" className="text-sm text-destructive">
          {failureText(t, setup.loginError)}
        </p>
      )}
      {busy && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          {swapLabsString(t, manual ? 'luxorVerifying' : 'luxorWaitingBrowser')}
        </p>
      )}
      <DialogFooter
        start={
          status.capabilities.browserLogin ? (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setManual(!manual)}
            >
              {swapLabsString(t, manual ? 'luxorUseBrowser' : 'luxorUseKey')}
            </Button>
          ) : undefined
        }
      >
        <Button type="button" variant="ghost" onClick={() => setup.setOpen(false)}>
          {swapLabsString(t, 'luxorCancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {swapLabsString(t, manual ? 'luxorSaveKey' : 'luxorSignIn')}
        </Button>
      </DialogFooter>
    </form>
  )
}
