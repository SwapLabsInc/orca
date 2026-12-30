import { useState } from 'react'
import { toast } from 'sonner'
import type { NodiaAgent } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-access'
import type { NodiaMachine } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-fleet'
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
import { useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'

export const agentNames: Record<NodiaAgent, string> = { claude: 'Claude Code', codex: 'Codex' }

export function ReconnectLogin({
  machine,
  agent,
  onClose
}: {
  machine: NodiaMachine
  agent: NodiaAgent
  onClose: () => void
}) {
  const t = useTranslate()
  const mounted = useMountedRef()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const reconnect = async () => {
    setPending(true)
    setError(undefined)
    const response = await window.api.ephemeralVm
      .nodiaWorkspace({
        method: 'credentials.reconnect',
        target: { workspaceId: machine.nodiaWorkspaceId },
        expected: machine.id,
        agent,
        acceptCredentialAccess: true
      })
      .catch(() => null)
    if (!mounted.current) {
      return
    }
    setPending(false)
    if (!response?.ok) {
      setError(response?.message || swapLabsString(t, 'luxorReconnectFailed'))
      return
    }
    toast.success(
      swapLabsString(t, 'luxorReconnected', { agent: agentNames[agent], name: machine.name })
    )
    onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent size="confirm" surface="security" scrollable>
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">{machine.name}</DialogTitle>
          <DialogDescription>
            {swapLabsString(t, 'luxorReconnectWarning', { agent: agentNames[agent] })}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {swapLabsString(t, 'luxorCancel')}
          </Button>
          <Button disabled={pending} onClick={() => void reconnect()}>
            {swapLabsString(t, pending ? 'luxorReconnecting' : 'luxorReconnectConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
