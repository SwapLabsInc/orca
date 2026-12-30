import { useEffect, useMemo, useState } from 'react'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import {
  luxorRecipe,
  luxorRecipeId
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useEphemeralVmRecipeOptions as useRecipeOptions } from './useEphemeralVmRecipeOptions'

type Args = Parameters<typeof useRecipeOptions>[0]

/** Older hosts and the web client have no Nodia, and with it no Luxor to offer. */
export const luxorOffered = (): boolean => typeof window.api.ephemeralVm?.nodia === 'function'

/**
 * Upstream's recipe choice with Luxor put before it. Luxor comes with Orca, so it is offered
 * without the recipes experiment and never read from a checkout: a recipe of a repository that
 * takes its ID is left out.
 */
export function useEphemeralVmRecipeOptions(args: Args) {
  const experiment = useAppStoreKey(
    'settings',
    (settings) => settings?.experimentalEphemeralVms === true
  )
  const draftsLuxor = args.initialRecipeId === luxorRecipeId
  const recipes = useRecipeOptions({
    ...args,
    enabled: args.enabled && experiment,
    initialRecipeId: draftsLuxor ? undefined : args.initialRecipeId
  })
  // undefined until the main process has said whether Nodia is bundled and can run here.
  const [bundled, setBundled] = useState<boolean>()
  useEffect(() => {
    let stale = false
    void Promise.resolve(window.api.ephemeralVm?.nodia?.({ method: 'available' }))
      .catch(() => undefined)
      .then((reply) => !stale && setBundled(reply?.ok === true))
    return () => {
      stale = true
    }
  }, [])
  const [initialRepoId, setInitialRepoId] = useState(args.repoId)
  if (initialRepoId === null && args.repoId !== null) {
    setInitialRepoId(args.repoId)
  }
  // What the person picked, for the project it was picked for.
  const [pick, setPick] = useState<{ repoId: string | null; luxor: boolean }>()
  const [changed, setChanged] = useState(false)

  const offered =
    args.enabled &&
    Boolean(args.repoId && args.repoExecutionHostId) &&
    args.repoIsGit &&
    !args.projectGroupTarget
  const local = !args.repoConnectionId && args.repoExecutionHostId === LOCAL_EXECUTION_HOST_ID
  // On another host Luxor is listed too: choosing it there asks for the local checkout.
  const listed = offered && bundled === true
  // A draft's Luxor comes back as upstream's recipes do: once, for the project it was saved with.
  const restores =
    draftsLuxor && (!args.restoresInitialRecipeOnce || (args.repoId === initialRepoId && !changed))
  const selected = listed && local && (pick?.repoId === args.repoId ? pick.luxor : restores)
  // Asked for by a draft, while it is not yet known whether Luxor can be offered.
  const unlisted =
    offered &&
    local &&
    bundled === undefined &&
    restores &&
    args.repoId === initialRepoId &&
    !changed

  const setSelectedRecipeId = useLatestHandler((recipeId: string | null): void => {
    setChanged(true)
    setPick({ repoId: args.repoId, luxor: recipeId === luxorRecipeId })
    recipes.setSelectedRecipeId(recipeId === luxorRecipeId ? null : recipeId)
  })
  /** Luxor for a local checkout that the composer is about to switch to. */
  const selectLocalLuxor = useLatestHandler((repoId: string): void => {
    setChanged(true)
    setPick({ repoId, luxor: true })
    recipes.setSelectedRecipeId(null)
  })
  // Upstream's list is state. Consumers compare this one the same way, so it keeps its identity.
  const custom = recipes.recipes
  const all = useMemo(
    () => [
      ...(listed ? [luxorRecipe] : []),
      ...custom.filter((recipe) => recipe.id !== luxorRecipeId)
    ],
    [listed, custom]
  )
  return {
    ...recipes,
    recipes: all,
    selectedRecipeId: selected ? luxorRecipeId : recipes.selectedRecipeId,
    setSelectedRecipeId,
    selectLocalLuxor,
    unlistedRecipeId: unlisted ? luxorRecipeId : recipes.unlistedRecipeId,
    restoringRecipe: (args.restoresInitialRecipeOnce && unlisted) || recipes.restoringRecipe
  }
}
