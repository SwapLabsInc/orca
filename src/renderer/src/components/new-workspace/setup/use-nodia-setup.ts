import type { NodiaAccess } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-access'
import type { NodiaSize } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-size'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type {
  NodiaRequest,
  NodiaResult
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-setup'

export function useNodiaSetup(repoId: string | null, isInFront?: () => boolean) {
  const [sizeChoice, setSizeChoice] = useState<{ repoId: string | null; size: NodiaSize }>()
  const [state, setState] = useState<{
    repoId: string
    result?: NodiaResult
    access?: NodiaAccess
    canRemember?: boolean
    pending?: NodiaRequest['action']
    loginError?: Extract<NodiaResult, { error: string }>['error']
    open: boolean
  } | null>(null)
  const [consent, setConsent] = useState<string>()
  const generation = useRef(0)
  const loginId = useRef<string | null>(null)
  const cancelLogin = useCallback(() => {
    const id = loginId.current
    if (id) {
      loginId.current = null
      void window.api.ephemeralVm.nodiaSetup({ action: 'cancelLogin', id }).catch(() => {})
    }
  }, [])
  const front = useLatestHandler(() => isInFront?.() ?? true)
  const invalidate = useCallback(() => {
    generation.current++
    cancelLogin()
  }, [cancelLogin])

  const run = useCallback(
    async (request: NodiaRequest): Promise<void> => {
      if (!repoId) {
        return
      }
      setConsent(undefined)
      const current = ++generation.current
      const { action } = request
      if (request.action === 'login') {
        loginId.current = request.id
      }
      setState((previous) => ({
        repoId,
        open: previous?.repoId === repoId && previous.open,
        pending: action,
        result: previous?.repoId === repoId ? previous.result : undefined
      }))
      let result: NodiaResult
      try {
        result = await window.api.ephemeralVm.nodiaSetup(request)
      } catch {
        result = { error: 'failed' }
      }
      if (current !== generation.current) {
        return
      }
      if (action === 'login') {
        loginId.current = null
        if ('error' in result) {
          const loginError = result.error === 'cancelled' ? undefined : result.error
          setState((previous) => previous && { ...previous, pending: undefined, loginError })
          return
        }
      }
      if ('status' in result && result.status.launch) {
        const { acceleration, accessScope: provider } = result.status.launch
        const preferences =
          provider && window.api.ephemeralVm.nodiaWorkspace
            ? await window.api.ephemeralVm
                .nodiaWorkspace({ method: 'credentials.preferences', repoId, provider })
                .catch(() => null)
            : null
        if (current !== generation.current) {
          return
        }
        setState({
          repoId,
          result,
          open: acceleration?.enabled === null && front(),
          access: preferences?.ok ? preferences.access : undefined,
          canRemember: preferences?.ok && preferences.canRemember
        })
        return
      }
      const show =
        ('error' in result || !result.status.ready) &&
        (action === 'status' || action === 'updateRelay') &&
        front()
      setState((previous) => ({ repoId, result, open: show || Boolean(previous?.open) }))
    },
    [repoId, front]
  )

  useEffect(() => {
    if (repoId) {
      void run({ action: 'status' })
    } else {
      setState(null)
    }
    return invalidate
  }, [repoId, run, invalidate])
  const active = repoId && state?.repoId === repoId ? state : null
  const status = active?.result && 'status' in active.result ? active.result.status : undefined
  const plan = status?.launch
  const chooseAcceleration = plan?.acceleration?.enabled === null
  const ready = plan ? !plan.issue && !plan.relayUpdate : status?.ready === true
  const needsConsent =
    !!plan && (plan.install || plan.image.kind === 'build' || plan.image.kind === 'recover')
  const approved = Boolean(plan && consent === `${repoId}:${plan.approval}`)
  const catalog = status?.capabilities
  const sizes = catalog?.sizes.filter((item) => !plan || plan.available.includes(item.id))
  const choice = sizeChoice?.repoId === repoId ? sizeChoice.size : undefined
  return {
    plan,
    access: active?.access,
    canRemember: active?.canRemember,
    setAccess: (key: 'claude' | 'codex' | 'remember', checked: boolean) => {
      setState((previous) => {
        if (
          !previous?.access ||
          previous.repoId !== repoId ||
          previous.access.revision !== active?.access?.revision
        ) {
          return previous
        }
        const access = { ...previous.access, [key]: checked }
        access.remember = Boolean(
          previous.canRemember && access.remember && (access.claude || access.codex)
        )
        return { ...previous, access }
      })
    },
    needsConsent,
    approved,
    approve: (value: boolean) =>
      setConsent(value && plan ? `${repoId}:${plan.approval}` : undefined),
    sizes,
    size:
      sizes?.find((item) => item.id === choice)?.id ??
      sizes?.find((item) => item.id === catalog?.defaultSize)?.id ??
      sizes?.[0]?.id,
    setSize: (size: NodiaSize) => setSizeChoice({ repoId, size }),
    visible: Boolean(repoId),
    open: active?.open ?? false,
    blocked:
      Boolean(repoId) &&
      (chooseAcceleration ||
        !ready ||
        !sizes?.length ||
        (needsConsent && !approved) ||
        Boolean(active?.pending) ||
        Boolean(active?.open)),
    pending: active?.pending,
    result: active?.result,
    loginError: active?.loginError,
    ready,
    setOpen: (open: boolean) => {
      if (!open) {
        cancelLogin()
      }
      setState((previous) => (previous ? { ...previous, open } : previous))
    },
    run
  }
}
