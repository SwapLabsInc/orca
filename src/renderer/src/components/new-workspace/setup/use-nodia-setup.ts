import type { NodiaAccess } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-access'
import type { NodiaSize } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-size'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { useAppStateViewActive } from '@/store/retained-views/app-state-view'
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
    pending?: NodiaRequest['action']
    loginError?: Extract<NodiaResult, { error: string }>
    open: boolean
  } | null>(null)
  const [consent, setConsent] = useState<string>()
  const [away, setAway] = useState<{ ms?: number; reading?: boolean }>({})
  const awayRead = useRef(0)
  // Settings, another window or the CLI can change this time. Create waits for the read.
  const readAway = useCallback(async () => {
    const current = ++awayRead.current
    setAway(({ ms }) => ({ ms, reading: true }))
    const reply = await window.api.ephemeralVm
      .nodiaWorkspace?.({ method: 'power.get' })
      .catch(() => null)
    if (current === awayRead.current) {
      setAway({ ms: reply?.ok ? reply.power?.awayMs : undefined })
    }
  }, [])
  // The start page stays mounted behind Settings, so it reads again when it is shown again.
  const shown = useAppStateViewActive()
  useEffect(() => {
    if (!repoId || !shown) {
      return
    }
    const read = () => void readAway()
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [repoId, shown, readAway])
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
      void readAway()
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
          const loginError = result.error === 'cancelled' ? undefined : result
          setState((previous) => previous && { ...previous, pending: undefined, loginError })
          return
        }
      }
      if ('status' in result && result.status.launch) {
        const provider = result.status.launch.accessScope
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
          open: false,
          access: preferences?.ok ? preferences.access : undefined
        })
        return
      }
      const show = (action === 'status' || action === 'updateRelay') && front()
      setState((previous) => ({ repoId, result, open: show || Boolean(previous?.open) }))
    },
    [repoId, front, readAway]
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
  const ready = Boolean(plan && !plan.issue && !plan.relayUpdate)
  const needsConsent =
    !!plan && (plan.install || plan.image.kind === 'build' || plan.image.kind === 'recover')
  const approved = Boolean(plan && consent === `${repoId}:${plan.approval}`)
  const catalog = status?.capabilities
  const sizes = catalog?.sizes.filter((item) => !plan || plan.available.includes(item.id))
  const choice = sizeChoice?.repoId === repoId ? sizeChoice.size : undefined
  return {
    plan,
    access: active?.access,
    awayMs: away.ms,
    setShare: (share: boolean) => {
      setState((previous) =>
        previous?.access &&
        previous.repoId === repoId &&
        previous.access.revision === active?.access?.revision
          ? { ...previous, access: { ...previous.access, share } }
          : previous
      )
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
      (!ready ||
        !sizes?.length ||
        (needsConsent && !approved) ||
        Boolean(active?.pending) ||
        Boolean(active?.open) ||
        Boolean(away.reading)),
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
