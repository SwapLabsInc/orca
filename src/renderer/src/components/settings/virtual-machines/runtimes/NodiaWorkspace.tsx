// @protected-copy
import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import { useRef, useState } from 'react'
import type { NodiaMachine } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-fleet'
import type {
  NodiaReview,
  NodiaWorkspaceRequest
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-workspace'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

type Action = Exclude<
  NodiaWorkspaceRequest,
  { method: 'workspace.review' | 'credentials.preferences' }
>
type Props = { machine: NodiaMachine; disabled: boolean; refresh: () => void }

async function execute(
  review: Extract<NodiaWorkspaceRequest, { method: 'workspace.review' }>,
  action?: Action
) {
  const api = window.api.ephemeralVm
  if (action) {
    const response = await api.nodiaWorkspace(action)
    if (!response.ok || action.method === 'workspace.restore') {
      return response
    }
  }
  return api.nodiaWorkspace(review)
}

function ConfirmationMessage({ confirm }: { confirm: Action }) {
  const t = useTranslate()
  return (
    <div className="space-y-2 text-sm">
      {'ref' in confirm && (
        <code className="block select-text break-all text-xs">{confirm.ref}</code>
      )}
      <p>
        {confirm.method === 'credentials.reconnect'
          ? t(
              'nodia.review.reconnectWarning',
              'Replace the {{agent}} login in this VM with the account selected in Orca? Code in this VM can use the login until it expires. Private checkpoints can retain it. The refresh token stays on this computer.',
              { agent: confirm.agent === 'claude' ? 'Claude Code' : 'Codex' }
            )
          : confirm.method === 'checkpoint.create'
            ? t(
                'nodia.review.snapshotWarning',
                'Save a private VM snapshot, including ignored files and any signed-in accounts. Stop edits and builds first. Storage may incur charges.'
              )
            : confirm.method === 'workspace.restore'
              ? t(
                  'nodia.review.restoreWarning',
                  'Start a billable replacement VM from this snapshot, including its saved credentials. The old VM stays paused. Reopen the workspace to reconnect.'
                )
              : t(
                  'nodia.review.removeWarning',
                  'Permanently delete this checkpoint? You will lose this recovery point.'
                )}
      </p>
    </div>
  )
}

export function NodiaWorkspace({ machine, disabled, refresh }: Props) {
  const t = useTranslate()
  const mounted = useMountedRef()
  const lock = useRef(false)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [review, setReview] = useState<NodiaReview>()
  const [confirm, setConfirm] = useState<Action>()
  const [error, setError] = useState<string>()
  const target = { workspaceId: machine.nodiaWorkspaceId }
  const expected = machine.id
  async function run(action?: Action) {
    if (lock.current) {
      return
    }
    lock.current = true
    setOpen(true)
    setReview(undefined)
    setConfirm(undefined)
    setError(undefined)
    setPending(true)
    const response = await execute({ method: 'workspace.review', target, expected }, action).catch(
      () => null
    )
    lock.current = false
    if (!mounted.current) {
      return
    }
    setPending(false)
    if (!response?.ok) {
      setError(
        response?.message ||
          t('nodia.review.error', 'Check the VM and checkpoint list before retrying.')
      )
    } else if (action?.method === 'workspace.restore') {
      setOpen(false)
      refresh()
    } else {
      setReview(response.review)
    }
  }
  const capture = t('nodia.review.capture', 'Create checkpoint')
  const restore = t('nodia.review.restore', 'Restore')
  const remove = t('nodia.review.remove', 'Delete checkpoint')
  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={disabled || pending}
        onClick={() => void run()}
      >
        {t('nodia.review.manage', 'Work & checkpoints')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="form" scrollable surface="security">
          <DialogHeader>
            <DialogTitle className="break-words">{machine.name}</DialogTitle>
            <DialogDescription>
              {t('nodia.review.title', 'Workspace recovery and sign-in')}
            </DialogDescription>
          </DialogHeader>
          {pending && (
            <p role="status" className="text-sm text-muted-foreground">
              {t('nodia.review.pending', 'Waiting for Nodia…')}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {confirm ? (
            <>
              <ConfirmationMessage confirm={confirm} />
              <DialogFooter>
                <Button variant="ghost" onClick={() => setConfirm(undefined)}>
                  {t('nodia.cancel', 'Cancel')}
                </Button>
                <Button
                  variant={confirm.method === 'checkpoint.remove' ? 'destructive' : 'default'}
                  disabled={
                    disabled ||
                    (confirm.method === 'credentials.reconnect' &&
                      (machine.orphan ||
                        machine.state !== 'RUNNING' ||
                        confirm.expected !== expected ||
                        confirm.target.workspaceId !== target.workspaceId))
                  }
                  onClick={() => void run(confirm)}
                >
                  {confirm.method === 'credentials.reconnect'
                    ? t('nodia.review.reconnect', 'Reconnect account')
                    : confirm.method === 'checkpoint.create'
                      ? capture
                      : confirm.method === 'workspace.restore'
                        ? restore
                        : remove}
                </Button>
              </DialogFooter>
            </>
          ) : (
            review && (
              <div className="space-y-4">
                {review.running ? (
                  <div className="space-y-2 text-sm">
                    <p>
                      {!review.git
                        ? t(
                            'nodia.review.unknown',
                            'Git status unavailable. Check the VM before deleting it.'
                          )
                        : review.git.changes || review.git.unpushed
                          ? t(
                              'nodia.review.changed',
                              'Unsaved work or unpushed commits detected. Push your work or create a checkpoint.'
                            )
                          : t(
                              'nodia.review.clean',
                              'No pending Git changes or unpushed commits detected.'
                            )}
                    </p>
                    {review.credentials && (
                      <Credentials
                        data={review.credentials}
                        reconnect={
                          !machine.orphan && machine.state === 'RUNNING'
                            ? (agent) =>
                                setConfirm({
                                  method: 'credentials.reconnect',
                                  target,
                                  expected,
                                  agent,
                                  acceptCredentialAccess: true
                                })
                            : undefined
                        }
                      />
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setConfirm({
                          method: 'checkpoint.create',
                          target,
                          expected,
                          acceptSnapshot: true
                        })
                      }
                    >
                      {capture}
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t(
                      'nodia.review.paused',
                      'Resume this VM to check Git and sign-in status or create a checkpoint.'
                    )}
                  </p>
                )}
                <CheckpointHistory
                  review={review}
                  target={target}
                  expected={expected}
                  setConfirm={setConfirm}
                />
              </div>
            )
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function CheckpointHistory({
  review,
  expected,
  target,
  setConfirm
}: {
  review: NodiaReview
  expected: string
  target: { workspaceId: string }
  setConfirm: (action: Action) => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const restore = t('nodia.review.restore', 'Restore')
  const remove = t('nodia.review.remove', 'Delete checkpoint')
  return (
    <div className="space-y-1">
      <h3 className="text-sm font-medium">{t('nodia.review.history', 'Checkpoints')}</h3>
      {review.running && !!review.checkpoints.length && (
        <p className="text-xs text-muted-foreground">
          {t('nodia.review.pause', 'Pause the VM before restoring a checkpoint.')}
        </p>
      )}
      {!review.checkpoints.length && (
        <p className="text-xs text-muted-foreground">
          {t('nodia.review.empty', 'No checkpoints saved.')}
        </p>
      )}
      {review.checkpoints.toReversed().map((cp) => (
        <div key={cp.ref} className="flex flex-wrap items-center gap-2 py-1 text-xs">
          <span className="mr-auto">
            {new Date(cp.createdAt).toLocaleString(locale)} · {cp.ref.slice(-8)}
          </span>
          {!cp.available ? (
            <span>{t('nodia.review.missing', 'Unavailable')}</span>
          ) : (
            <>
              {!review.running && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setConfirm({
                      method: 'workspace.restore',
                      ref: cp.ref,
                      target,
                      expected,
                      acceptCharges: true,
                      acceptSnapshot: true,
                      operationId: createNonSecureContextUuid()
                    })
                  }
                >
                  {restore}
                </Button>
              )}
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  setConfirm({
                    method: 'checkpoint.remove',
                    target,
                    ref: cp.ref,
                    confirm: true
                  })
                }
              >
                {remove}
              </Button>
            </>
          )}
        </div>
      ))}
    </div>
  )
}

function Credentials({
  data,
  reconnect
}: {
  data: NonNullable<NodiaReview['credentials']>
  reconnect?: (agent: 'claude' | 'codex') => void
}) {
  const t = useTranslate()
  const labels = {
    signed_in: t('nodia.review.signedIn', 'Signed in'),
    needs_login: t('nodia.review.login', 'Sign in'),
    unavailable: t('nodia.review.unavailable', 'CLI unavailable'),
    unknown: t('nodia.review.unverified', 'Unverified'),
    brokered: t('nodia.review.brokered', 'Via AgentBox'),
    rejected: t('nodia.review.rejected', 'Check host login'),
    local: t('nodia.review.local', 'Local only')
  }
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>
        {t('nodia.review.service', '{{service}} · {{state}}', {
          service: 'Git',
          state: labels[data.git]
        })}
      </p>
      {(['claude', 'codex'] as const).map((agent) => {
        const service = agent === 'claude' ? 'Claude Code' : 'Codex'
        return (
          <div key={agent} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {t('nodia.review.service', '{{service}} · {{state}}', {
                service,
                state: labels[data[agent]]
              })}
            </span>
            {reconnect && data[agent] !== 'unavailable' && (
              <Button type="button" size="xs" variant="outline" onClick={() => reconnect(agent)}>
                {t('nodia.review.reconnectAgent', 'Reconnect {{agent}}', { agent: service })}
              </Button>
            )}
          </div>
        )
      })}
      {data.actions.map((a) => (
        <p key={a.command}>
          {a.where === 'host'
            ? t('nodia.review.host', 'Run locally')
            : t('nodia.review.guest', 'Run in the VM')}{' '}
          <code className="select-text">{a.command}</code>
        </p>
      ))}
    </div>
  )
}
