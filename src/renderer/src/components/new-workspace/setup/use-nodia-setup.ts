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
    pending?: NodiaRequest['action']
    loginError?: Extract<NodiaResult, { error: string }>['error']
    open: boolean
  } | null>(null)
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
      const show = ('error' in result || !result.status.ready) && action === 'status' && front()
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
  const ready = status?.ready === true
  const catalog = status?.capabilities
  const choice = sizeChoice?.repoId === repoId ? sizeChoice.size : undefined
  return {
    sizes: catalog?.sizes,
    size: catalog?.sizes.find((item) => item.id === choice)?.id ?? catalog?.defaultSize,
    setSize: (size: NodiaSize) => setSizeChoice({ repoId, size }),
    visible: Boolean(repoId),
    open: active?.open ?? false,
    blocked: Boolean(repoId) && (!ready || Boolean(active?.pending) || Boolean(active?.open)),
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
