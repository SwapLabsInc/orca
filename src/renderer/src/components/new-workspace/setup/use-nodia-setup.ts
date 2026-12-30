import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  NodiaAccess,
  NodiaFailure,
  NodiaLaunch,
  NodiaReply
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { isNodiaRecipeId } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { useAppStateViewActive } from '@/store/retained-views/app-state-view'
import { useAppStoreKey } from '@/store/use-app-store-keys'

type Method = 'setup.status' | 'setup.updateRelay' | 'auth.login' | 'auth.logout'
export type NodiaSetupRequest = { method: Method; [field: string]: unknown }
const noAnswer: NodiaFailure = { ok: false, error: { code: 'failed' } }
// The size last chosen for a project, so that a restored draft comes back with it.
const chosenSizes = new Map<string, string>()

export function useNodiaSetup(
  target: false | { repoId: string | null; selectedEphemeralVmRecipeId?: string | null },
  isInFront?: () => boolean
) {
  // Older hosts and the web client have no Nodia to ask.
  const repoId =
    target &&
    isNodiaRecipeId(target.selectedEphemeralVmRecipeId) &&
    typeof window.api.ephemeralVm?.nodia === 'function'
      ? target.repoId
      : null
  const [sizeChoice, setSizeChoice] = useState<{ repoId: string | null; size: string }>()
  const [state, setState] = useState<{
    repoId: string
    result?: NodiaReply<Method>
    access?: NodiaAccess
    pending?: Method
    loginError?: NodiaFailure['error']
    open: boolean
  } | null>(null)
  const [consent, setConsent] = useState<string>()
  const generation = useRef(0)
  const loginId = useRef<unknown>(null)
  const cancelLogin = useCallback(() => {
    const id = loginId.current
    if (id) {
      loginId.current = null
      void window.api.ephemeralVm.nodia({ method: 'auth.cancel', id }).catch(() => {})
    }
  }, [])
  const front = useLatestHandler(() => isInFront?.() ?? true)
  const invalidate = useCallback(() => {
    generation.current++
    cancelLogin()
  }, [cancelLogin])

  const run = useCallback(
    async (request: NodiaSetupRequest): Promise<void> => {
      if (!repoId) {
        return
      }
      setConsent(undefined)
      const current = ++generation.current
      const { method } = request
      if (method === 'auth.login') {
        loginId.current = request.id
      }
      setState((previous) => ({
        repoId,
        open: previous?.repoId === repoId && previous.open,
        pending: method,
        result: previous?.repoId === repoId ? previous.result : undefined
      }))
      const result = await window.api.ephemeralVm.nodia(request).catch(() => noAnswer)
      if (current !== generation.current) {
        return
      }
      if (method === 'auth.login') {
        loginId.current = null
        if (!result.ok) {
          const loginError = result.error.code === 'cancelled' ? undefined : result.error
          setState((previous) => previous && { ...previous, pending: undefined, loginError })
          return
        }
      }
      if (result.ok && result.result.launch) {
        const provider = result.result.launch.accessScope
        const preferences = provider
          ? await window.api.ephemeralVm
              .nodia({ method: 'credentials.preferences', repoId, provider })
              .catch(() => null)
          : null
        if (current !== generation.current) {
          return
        }
        setState({
          repoId,
          result,
          open: false,
          access: preferences?.ok ? preferences.result.access : undefined
        })
        return
      }
      const show = (method === 'setup.status' || method === 'setup.updateRelay') && front()
      setState((previous) => ({ repoId, result, open: show || Boolean(previous?.open) }))
    },
    [repoId, front]
  )

  const active = repoId && state?.repoId === repoId ? state : null
  const read = useLatestHandler(() => {
    // A sign-in or another read for this project is already on its way.
    if (!active?.pending) {
      void run({ method: 'setup.status' })
    }
  })
  // The start page stays mounted behind Settings, where the running time and with it the approval
  // can change, so it reads again when it is shown again.
  const shown = useAppStateViewActive()
  // A create that failed may have met a changed plan. Nodia's sentence is in its log.
  const refused = useAppStoreKey('pendingWorktreeCreations', (creations) =>
    Object.entries(creations)
      .filter(([, { status, request }]) => status === 'error' && request.ephemeralVmRecipe?.nodia)
      .map(([id]) => id)
      .join()
  )
  useEffect(() => {
    if (repoId && shown) {
      read()
    } else if (!repoId) {
      setState(null)
    }
  }, [repoId, shown, refused, read])
  useEffect(() => invalidate, [repoId, invalidate])

  const status = active?.result?.ok ? active.result.result : undefined
  const plan = status?.launch
  const ready = Boolean(plan && !plan.blocked)
  const needsConsent = Boolean(plan?.consent)
  const approved = Boolean(plan && consent === `${repoId}:${plan.approval}`)
  const catalog = status?.capabilities
  const sizes = catalog?.sizes.filter((item) => !plan || plan.available.includes(item.id))
  const choice = sizeChoice?.repoId === repoId ? sizeChoice.size : chosenSizes.get(repoId ?? '')
  const size =
    sizes?.find((item) => item.id === choice)?.id ??
    sizes?.find((item) => item.id === catalog?.defaultSize)?.id ??
    sizes?.[0]?.id
  return {
    plan,
    access: active?.access,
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
    size,
    setSize: (value: string) => {
      chosenSizes.set(repoId ?? '', value)
      setSizeChoice({ repoId, size: value })
    },
    /** What Create sends along. The approval covers the running time the person was shown. */
    launch: useLatestHandler((): NodiaLaunch | undefined =>
      repoId && size
        ? { size, approval: plan?.approval, awayMs: plan?.awayMs, access: active?.access }
        : undefined
    ),
    visible: Boolean(repoId),
    open: active?.open ?? false,
    blocked:
      Boolean(repoId) &&
      (!ready ||
        !sizes?.length ||
        (needsConsent && !approved) ||
        Boolean(active?.pending) ||
        Boolean(active?.open)),
    pending: active?.pending,
    status,
    failure: active?.result?.ok === false ? active.result.error : undefined,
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
