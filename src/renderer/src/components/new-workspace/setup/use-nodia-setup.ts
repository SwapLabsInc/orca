import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
// What a person chose in a draft. A page that is not shown is unmounted, and comes back with this.
const drafts = new Map<string, { size?: string; access?: NodiaAccess }>()

export function useNodiaSetup(
  target: false | { repoId: string | null; selectedEphemeralVmRecipeId?: string | null },
  isInFront?: () => boolean,
  draft?: { draftScopeKey: string }
) {
  // Older hosts and the web client have no Nodia to ask.
  const repoId =
    target &&
    isNodiaRecipeId(target.selectedEphemeralVmRecipeId) &&
    typeof window.api.ephemeralVm?.nodia === 'function'
      ? target.repoId
      : null
  const draftKey = draft && repoId ? `${draft.draftScopeKey} ${repoId}` : undefined
  const [sizeChoice, setSizeChoice] = useState<{ repoId: string | null; size: string }>()
  const [state, setState] = useState<{
    repoId: string
    result?: NodiaReply<Method>
    access?: NodiaAccess
    pending?: Method
    loginError?: NodiaFailure['error']
    open: boolean
    /** The person closed the dialog, so only they open it again. */
    dismissed?: boolean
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
    async (request: NodiaSetupRequest, byItself = false): Promise<void> => {
      if (!repoId) {
        return
      }
      setConsent(undefined)
      const current = ++generation.current
      const { method } = request
      if (method === 'auth.login') {
        loginId.current = request.id
      }
      setState((previous) => {
        const same = previous?.repoId === repoId ? previous : undefined
        return {
          ...same,
          repoId,
          open: Boolean(same?.open),
          // What a person asks for may say how it went, although they closed the dialog before.
          dismissed: byItself && same?.dismissed,
          pending: method,
          loginError: undefined
        }
      })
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
        const access = preferences?.ok ? preferences.result.access : undefined
        setState((previous) => {
          const chosen =
            (previous?.repoId === repoId ? previous.access : undefined) ??
            (draftKey ? drafts.get(draftKey)?.access : undefined)
          // What the person ticked stands until a read says that the accounts are others.
          const kept = access && chosen?.revision !== access.revision ? access : chosen
          return { repoId, result, open: false, access: kept }
        })
        return
      }
      const show = (method === 'setup.status' || method === 'setup.updateRelay') && front()
      setState((previous) => {
        const same = previous?.repoId === repoId ? previous : undefined
        const { open, dismissed, access } = same ?? {}
        // Once the person has closed the dialog, only they open it again. What they ticked waits too.
        return { repoId, result, access, dismissed, open: Boolean(open) || (show && !dismissed) }
      })
    },
    [repoId, draftKey, front]
  )

  const active = repoId && state?.repoId === repoId ? state : null
  const read = useLatestHandler(() => {
    // A sign-in or another read for this project is already on its way.
    if (!active?.pending) {
      void run({ method: 'setup.status' }, true)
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
  const choice =
    sizeChoice?.repoId === repoId ? sizeChoice.size : draftKey && drafts.get(draftKey)?.size
  const size =
    sizes?.find((item) => item.id === choice)?.id ??
    sizes?.find((item) => item.id === catalog?.defaultSize)?.id ??
    sizes?.[0]?.id
  const access = active?.access
  const approval = plan?.approval
  const awayMs = plan?.awayMs
  /** What Create sends along. The approval covers the running time the person was shown. */
  const launch = useMemo(
    (): NodiaLaunch | undefined =>
      repoId && size ? { size, approval, awayMs, access } : undefined,
    [repoId, size, approval, awayMs, access]
  )
  return {
    plan,
    access,
    setShare: (share: boolean) => {
      if (!access) {
        return
      }
      const chosen = { ...access, share }
      if (draftKey) {
        drafts.set(draftKey, { ...drafts.get(draftKey), access: chosen })
      }
      setState((previous) =>
        previous?.repoId === repoId && previous.access?.revision === access.revision
          ? { ...previous, access: chosen }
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
      if (draftKey) {
        drafts.set(draftKey, { ...drafts.get(draftKey), size: value })
      }
      setSizeChoice({ repoId, size: value })
    },
    launch,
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
      setState((previous) =>
        previous ? { ...previous, open, dismissed: previous.dismissed || !open } : previous
      )
    },
    run
  }
}
