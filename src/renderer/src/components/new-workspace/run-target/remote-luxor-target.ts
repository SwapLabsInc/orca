import {
  getProjectHostSetupSelectionKey,
  type NeedsSetupProjectHostOption
} from '@/lib/workspace/creation/project-host-setup-options'
import { LOCAL_EXECUTION_HOST_ID } from '#shared/execution-host/execution-host'
import { luxorRecipeId } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import type { Translate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'
import type { NewWorkspaceComposerCardProps } from '../composer/new-workspace-composer-card-props'

export function remoteLuxorTarget(
  props: Pick<
    NewWorkspaceComposerCardProps,
    | 'noProjectRunOn'
    | 'selectedRepoExecutionHostId'
    | 'selectedRepoIsGit'
    | 'ephemeralVmRecipes'
    | 'selectedProjectId'
    | 'projectHostSetupOptions'
    | 'onEphemeralVmRecipeChange'
    | 'onProjectHostSetupChange'
  >,
  setLocation: (option: NeedsSetupProjectHostOption, destination: 'luxor') => void,
  t: Translate
) {
  const host = props.selectedRepoExecutionHostId
  if (
    !host ||
    host === LOCAL_EXECUTION_HOST_ID ||
    !props.selectedRepoIsGit ||
    props.noProjectRunOn
  ) {
    return
  }
  const recipe = props.ephemeralVmRecipes?.find((item) => item.id === luxorRecipeId)
  if (!recipe) {
    return
  }
  const source = props.projectHostSetupOptions?.find(
    (option) =>
      option.hostId === LOCAL_EXECUTION_HOST_ID && option.projectId === props.selectedProjectId
  )
  const disabled = !source || (source.kind === 'needs-setup' && !source.canSetLocation)
  const description =
    source?.kind === 'ready'
      ? swapLabsString(t, 'luxorLocalSource', { path: source.path })
      : source?.canSetLocation
        ? swapLabsString(t, 'luxorChooseLocal')
        : (source?.detail ?? swapLabsString(t, 'luxorNeedsLocal'))
  return {
    ephemeralVmRecipes: [{ ...recipe, disabled, description }],
    onEphemeralVmRecipeChange: (recipeId: string | null) => {
      if (recipeId !== luxorRecipeId) {
        props.onEphemeralVmRecipeChange?.(recipeId)
      } else if (source?.kind === 'ready') {
        props.onProjectHostSetupChange?.(getProjectHostSetupSelectionKey(source), 'luxor')
      } else if (source?.canSetLocation) {
        setLocation(source, 'luxor')
      }
    }
  }
}
