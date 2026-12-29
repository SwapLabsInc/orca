import { luxorRecipeId } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { OrcaVmRecipe } from '../../../../../shared/workspace-setup/orca-yaml-hook-types'
import type { EphemeralVmFailure } from '../../../../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-failure-copy'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { ephemeralVmErrorText } from '@/runtime/ephemeral-vm/ephemeral-vm-error-copy'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'

type EphemeralVmRecipeOptionsArgs = {
  enabled: boolean
  bundledOnly: boolean
  repoId: string | null
  repoIsGit: boolean
  repoConnectionId: string | null
  repoExecutionHostId: ExecutionHostId | null
  projectGroupTarget: boolean
  initialRecipeId?: string
  /** Only for the first project, and never over the user's pick; otherwise any project listing it gets it. */
  restoresInitialRecipeOnce: boolean
}

export function useEphemeralVmRecipeOptions(args: EphemeralVmRecipeOptionsArgs): {
  recipes: OrcaVmRecipe[]
  selectedRecipeId: string | null
  setSelectedRecipeId: (recipeId: string | null) => void
  selectLocalLuxor: (repoId: string) => void
  /** Asked for, but the list to pick it from has not been read. */
  unlistedRecipeId: string | null
  /** A draft's recipe is still being looked up; creating now would run without it. */
  restoringRecipe: boolean
  error: string | null
} {
  const [recipes, setRecipes] = useState<OrcaVmRecipe[]>([])
  const [selectedRecipeId, setSelectedRecipeId] = useState<string | null>(null)
  const [listed, setListed] = useState(false)
  const [settled, setSettled] = useState(false)
  const [initialRepoId, setInitialRepoId] = useState<string | null>(() => args.repoId)
  if (initialRepoId === null && args.repoId !== null) {
    setInitialRepoId(args.repoId)
  }
  const [userChangedSelection, setUserChangedSelection] = useState(false)
  const userChangedSelectionRef = useRef(false)
  const localLuxor = useRef<string | null>(null)
  const handleSelectRecipeId = useCallback((recipeId: string | null): void => {
    localLuxor.current = null
    userChangedSelectionRef.current = true
    setUserChangedSelection(true)
    setSelectedRecipeId(recipeId)
  }, [])
  const selectLocalLuxor = useCallback(
    (repoId: string) => {
      handleSelectRecipeId(luxorRecipeId)
      localLuxor.current = repoId
    },
    [handleSelectRecipeId]
  )
  // Failures stay coded until render so a language switch relocalizes them.
  const [errors, setErrors] = useState<EphemeralVmFailure[]>([])
  const requestGeneration = useRef(0)
  const local = !args.repoConnectionId && args.repoExecutionHostId === LOCAL_EXECUTION_HOST_ID
  const canLoad =
    args.enabled &&
    Boolean(args.repoId && args.repoExecutionHostId) &&
    args.repoIsGit &&
    !args.projectGroupTarget
  const bundledOnly = !local || args.bundledOnly

  const load = useCallback(
    (resetSelection: boolean): void => {
      const generation = ++requestGeneration.current
      if (resetSelection) {
        if (!local || !canLoad || localLuxor.current !== args.repoId) {
          localLuxor.current = null
          setSelectedRecipeId(null)
        }
        setRecipes([])
        setListed(false)
        setSettled(false)
        setErrors([])
      }
      if (!canLoad || !args.repoId) {
        return
      }
      void window.api.ephemeralVm
        .listRecipes(
          local ? { repoId: args.repoId, bundledOnly } : { repoId: null, bundledOnly: true }
        )
        .then((result) => {
          if (generation !== requestGeneration.current) {
            return
          }
          const nextRecipes = result.recipes ?? []
          setRecipes(nextRecipes)
          setListed(result.status !== 'error')
          setSettled(true)
          const keepLuxor = local && localLuxor.current === args.repoId
          setSelectedRecipeId((current) => {
            if (!local) {
              return null
            }
            if (keepLuxor) {
              return luxorRecipeId
            }
            if (resetSelection) {
              return args.initialRecipeId &&
                (!args.restoresInitialRecipeOnce ||
                  (args.repoId === initialRepoId && !userChangedSelectionRef.current)) &&
                nextRecipes.some((recipe) => recipe.id === args.initialRecipeId)
                ? args.initialRecipeId
                : null
            }
            return current && nextRecipes.some((recipe) => recipe.id === current) ? current : null
          })
          const diagnosticMessages = (result.diagnostics ?? []).map((diagnostic) => {
            const recipeLabel = `environmentRecipes[${diagnostic.index}]`
            const fieldLabel = diagnostic.field ? `.${diagnostic.field}` : ''
            return { error: `${recipeLabel}${fieldLabel}: ${diagnostic.message}` }
          })
          setErrors([
            ...(result.status === 'error' && result.message
              ? [
                  {
                    error: result.message,
                    errorCode: result.messageCode,
                    errorParams: result.messageParams
                  }
                ]
              : []),
            ...diagnosticMessages
          ])
        })
        .catch((cause) => {
          if (generation !== requestGeneration.current) {
            return
          }
          setRecipes([])
          if (!localLuxor.current) {
            setSelectedRecipeId(null)
          }
          setErrors([{ error: errorMessage(cause) }])
          setSettled(true)
        })
    },
    [
      bundledOnly,
      local,
      args.initialRecipeId,
      args.repoId,
      args.restoresInitialRecipeOnce,
      canLoad,
      initialRepoId
    ]
  )

  useEffect(() => {
    load(true)
    return () => {
      requestGeneration.current += 1
    }
  }, [load])

  useEffect(() => {
    if (!canLoad || bundledOnly || !window.api.plugins?.onChanged) {
      return
    }
    return window.api.plugins.onChanged((event) => {
      if (event?.contentPacksChanged ?? true) {
        load(false)
      }
    })
  }, [bundledOnly, canLoad, load])

  useUiLanguageRevision(canLoad && errors.length > 0)
  const error = errors.map(ephemeralVmErrorText).filter(Boolean).join('\n') || null
  const unlistedRecipeId =
    local && !listed && canLoad && args.repoId === initialRepoId && !userChangedSelection
      ? (args.initialRecipeId ?? null)
      : null
  return {
    recipes,
    selectedRecipeId: local ? selectedRecipeId : null,
    selectLocalLuxor,
    setSelectedRecipeId: handleSelectRecipeId,
    unlistedRecipeId,
    restoringRecipe: args.restoresInitialRecipeOnce && unlistedRecipeId !== null && !settled,
    error
  }
}
