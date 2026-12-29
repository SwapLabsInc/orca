// @protected-copy
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import type { NodiaStatus } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-setup'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useRef, useState } from 'react'
import { Check, CircleDashed, Loader2 } from 'lucide-react'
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
import { useTranslate } from '@/i18n/use-translate'
import type { useNodiaSetup } from './use-nodia-setup'

function StatusRow({ name, ok, detail }: { name: string; ok: boolean; detail: string }) {
  const Icon = ok ? Check : CircleDashed
  return (
    <div className="flex items-center gap-2 py-1.5 text-sm">
      <Icon aria-hidden className="size-4 text-muted-foreground" />
      <span>{name}</span>
      <span className="ml-auto text-xs text-muted-foreground">{detail}</span>
    </div>
  )
}

type SetupProps = { setup: ReturnType<typeof useNodiaSetup> }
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
        {nodia.pending
          ? t('nodia.progress', 'Checking Tenki…')
          : nodia.ready
            ? t('nodia.manage', 'Tenki ready · Manage')
            : t('nodia.configure', 'Set up Tenki')}
      </Button>

      {nodia.open && <NodiaSetupDialog setup={nodia} />}
    </div>
  )
}

function NodiaSizePicker({ setup }: SetupProps) {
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

function NodiaSetupDialog({ setup }: SetupProps): React.JSX.Element {
  const t = useTranslate()
  const [signingOut, setSigningOut] = useState(false)
  const { result, pending, run } = setup
  const busy = Boolean(pending)
  const status = result && 'status' in result ? result.status : undefined
  const error = result && 'error' in result ? result.error : undefined
  const { prepare, retry, signIn } = setupStep(status)
  const errors = {
    browser: t(
      'nodia.browserFailed',
      'Browser sign-in failed or timed out. Try again or use an API key.'
    ),
    cancelled: t('nodia.cancelled', 'Sign-in cancelled.'),
    missing: t(
      'nodia.missing',
      'Nodia is missing from this Orca build. Run pnpm build:nodia with the path to a trusted Nodia checkout in the Orca app source.'
    ),
    platform: t('nodia.platform', 'Nodia requires macOS or Linux.'),
    busy: t('nodia.busy', 'Setup is running in another window. Check again when it finishes.'),
    key: t('nodia.keyError', 'Check your Luxor API key and network connection, then try again.'),
    vault: t('nodia.vault', 'Unlock your system keychain. On Linux, install libsecret-tools.'),
    node_version: t(
      'nodia.nodeVersion',
      'AgentBox requires Node.js 22.15 or newer. Install Node.js 24 and restart Orca.'
    ),
    provider: t(
      'nodia.providerError',
      'AgentBox could not register Luxor. Check for a conflicting Luxor or Tenki plugin.'
    ),
    install: t(
      'nodia.install',
      'Could not install AgentBox or its provider. Check npm and network access.'
    ),
    hub: t(
      'nodia.hubError',
      'Stop the existing AgentBox hub after active work finishes, then retry setup.'
    ),
    image: t(
      'nodia.imageError',
      'Image preparation could not be verified. Check the Luxor dashboard before trying again.'
    ),
    failed: t(
      'nodia.failed',
      'Could not run Nodia. Check that Node 24 is on your PATH and run nodia doctor.'
    )
  }
  const onSubmit = (): void => {
    if (busy) {
      return
    }
    if (signingOut) {
      setSigningOut(false)
      void run({ action: 'logout' })
    } else if (retry || !status) {
      void run({ action: 'status' })
    } else if (prepare) {
      void run({ action: 'prepare' })
    } else if (status.ready) {
      setup.setOpen(false)
    } else {
      void run({ action: 'setup' })
    }
  }
  const label = signingOut
    ? t('nodia.logout', 'Disconnect and sign out')
    : retry || !status
      ? t('nodia.retry', 'Check again')
      : prepare
        ? t('nodia.prepare', 'Prepare paid image')
        : status.ready
          ? t('nodia.done', 'Done')
          : t('nodia.setup', 'Set up AgentBox')
  return (
    <Dialog open={setup.open} onOpenChange={setup.setOpen}>
      <DialogContent size="form" surface="security" scrollable>
        <DialogHeader>
          <DialogTitle>{t('nodia.title', 'Tenki via Nodia')}</DialogTitle>
          <DialogDescription>
            {t(
              'nodia.description',
              'Connect your Luxor account to run workspaces on Tenki. Setup is shared across projects on this computer.'
            )}
          </DialogDescription>
        </DialogHeader>
        {status && signIn && !signingOut ? (
          <LuxorLogin
            setup={setup}
            status={status}
            error={setup.loginError ? errors[setup.loginError] : undefined}
          />
        ) : (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onSubmit()
            }}
          >
            {status && !signingOut && <SetupDetails status={status} errors={errors} />}
            {signingOut && (
              <p className="text-sm">
                {t(
                  'nodia.logoutWarning',
                  'This removes the saved key and stops the Nodia-managed hub. Active connections may break. Running VMs can still incur charges.'
                )}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {errors[error]}
              </p>
            )}
            {pending && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                {pending === 'prepare'
                  ? t('nodia.preparing', 'Preparing the image. This can take several minutes…')
                  : pending === 'setup'
                    ? t('nodia.settingUp', 'Checking the key and setting up AgentBox…')
                    : pending === 'logout'
                      ? t('nodia.loggingOut', 'Signing out…')
                      : t('nodia.checking', 'Checking setup…')}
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
                    {t('nodia.signOut', 'Sign out')}
                  </Button>
                ) : undefined
              }
            >
              {(!status?.ready || signingOut) && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => (signingOut ? setSigningOut(false) : setup.setOpen(false))}
                >
                  {t('nodia.cancel', 'Cancel')}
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

function setupStep(status?: NodiaStatus) {
  return {
    connected: status?.tenki === 'verified',
    running: status?.hubUsable === true,
    needsKey: status?.tenki === 'missing',
    prepare: status?.nextAction === 'prepare',
    signIn: status?.nextAction === 'login',
    retry: !status || status.nextAction === 'retry'
  }
}

function SetupDetails({
  status,
  errors
}: {
  status: NodiaStatus
  errors: { key: string; image: string; hub: string }
}) {
  const t = useTranslate()
  const { connected, running, prepare, needsKey, retry } = setupStep(status)
  const backup = (found: boolean) =>
    found ? t('nodia.found', 'Backup found') : t('nodia.noBackup', 'No backup')

  return (
    <>
      <div className="divide-y divide-border rounded-md border border-border px-3 py-1">
        <StatusRow
          name={status.capabilities.name}
          ok={connected}
          detail={
            connected
              ? t('nodia.verified', 'Verified')
              : needsKey
                ? t('nodia.notConnected', 'Not connected')
                : t('nodia.unverified', 'Could not verify')
          }
        />
        <StatusRow
          name="AgentBox"
          ok={running}
          detail={running ? t('nodia.running', 'Running') : t('nodia.offline', 'Unavailable')}
        />
        <StatusRow
          name={t('nodia.base', 'Base image')}
          ok={status.image === 'ready'}
          detail={
            status.image === 'ready'
              ? t('nodia.ready', 'Ready')
              : status.image === 'missing'
                ? t('nodia.notPrepared', 'Not prepared')
                : t('nodia.unchecked', 'Unverified')
          }
        />
        <StatusRow
          name="GitHub CLI"
          ok={status.github}
          detail={
            status.github ? t('nodia.connected', 'Connected') : t('nodia.absent', 'Not detected')
          }
        />
        <StatusRow name="Claude Code" ok={status.claude} detail={backup(status.claude)} />
        <StatusRow name="Codex" ok={status.codex} detail={backup(status.codex)} />
      </div>
      <p className="text-sm text-muted-foreground">
        {prepare
          ? t(
              'nodia.cost',
              'Preparing an image starts a billable Tenki VM and copies local agent settings and plugins into a reusable snapshot. Check your Luxor account before continuing.'
            )
          : status.ready
            ? t(
                'nodia.finish',
                'Creating a workspace uses billable compute. You may need to sign in to GitHub or your agent inside the VM.'
              )
            : status.tenki === 'unverified'
              ? errors.key
              : status.image === 'unavailable'
                ? errors.image
                : retry
                  ? errors.hub
                  : t(
                      'nodia.trust',
                      'Setup installs AgentBox and the Luxor provider locally and starts a local hub. The provider can access host files and credentials. No VM will be created in this step.'
                    )}
      </p>
    </>
  )
}

function LuxorLogin({
  setup,
  status,
  error
}: SetupProps & { status: NodiaStatus; error?: string }) {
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
      {status.reauthRequired && (
        <p className="text-sm">
          {t(
            'nodia.expired',
            'Your key expired or was revoked. Sign in again to the same workspace.'
          )}
        </p>
      )}
      {disconnect && (
        <p className="text-sm">
          {t(
            'nodia.disconnect',
            'After verifying the new key, Nodia will stop its hub. This can interrupt active connections.'
          )}
        </p>
      )}
      {!manual && (
        <p className="text-sm text-muted-foreground">
          {t(
            'nodia.browserInfo',
            'Nodia downloads the Luxor CLI on first use. Choose a workspace in your browser. Nodia saves the 30-day key in your system keychain.'
          )}
        </p>
      )}
      {manual && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="nodia-key" className="text-sm font-medium">
              {t('nodia.apiKey', 'Luxor API key')}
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
              {t('nodia.dashboard', 'Open Luxor dashboard')}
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
          <p className="text-xs text-muted-foreground">
            {t('nodia.secure', 'Nodia verifies the key and saves it in your system keychain.')}
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {busy && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          {manual
            ? t('nodia.verifying', 'Verifying your key…')
            : t('nodia.waiting', 'Waiting for browser sign-in…')}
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
              {manual ? t('nodia.useBrowser', 'Use browser') : t('nodia.useKey', 'Use API key')}
            </Button>
          ) : undefined
        }
      >
        <Button type="button" variant="ghost" onClick={() => setup.setOpen(false)}>
          {t('nodia.cancel', 'Cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {manual ? t('nodia.saveKey', 'Save key') : t('nodia.signIn', 'Sign in with Luxor')}
        </Button>
      </DialogFooter>
    </form>
  )
}
