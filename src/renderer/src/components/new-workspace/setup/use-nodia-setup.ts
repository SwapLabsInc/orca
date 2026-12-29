import { useCallback, useEffect, useRef, useState } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type {
  NodiaRequest,
  NodiaResult
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-setup'

export function useNodiaSetup(repoId: string | null, isInFront?: () => boolean) {
  const [state, setState] = useState<{
    repoId: string
    result?: NodiaResult
    pending?: NodiaRequest['action']
    open: boolean
  } | null>(null)
  const generation = useRef(0)
  const front = useLatestHandler(() => isInFront?.() ?? true)
  const invalidate = useCallback(() => {
    generation.current++
  }, [])

  const run = useCallback(
    async (request: NodiaRequest): Promise<void> => {
      if (!repoId) {
        return
      }
      const current = ++generation.current
      const { action } = request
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
      const show = ('error' in result || !result.status.ready) && front()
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
  const ready = Boolean(active?.result && 'status' in active.result && active.result.status.ready)
  return {
    visible: Boolean(repoId),
    open: active?.open ?? false,
    blocked: Boolean(repoId) && (!ready || Boolean(active?.pending) || Boolean(active?.open)),
    pending: active?.pending,
    result: active?.result,
    ready,
    setOpen: (open: boolean) =>
      setState((previous) => (previous ? { ...previous, open } : previous)),
    run
  }
}
