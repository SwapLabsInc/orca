import { isNodiaRecipeId } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { findVmKeptAfterDeletion as findKeptVm } from './remaining-vm-workspaces'

/** A Luxor VM kept without its workspace lets go of it: no list offers to delete a VM that a workspace holds. */
export const findVmKeptAfterDeletion: typeof findKeptVm = async (path, vm, deletion, ...rest) => {
  const kept = await findKeptVm(path, vm, deletion, ...rest)
  const stillNamesDeleted =
    kept?.runtime.workspaceId === deletion.workspaceId && !kept.update?.workspaceId
  return kept && stillNamesDeleted && isNodiaRecipeId(kept.runtime.recipeId)
    ? { ...kept, update: { ...kept.update, workspaceId: null } }
    : kept
}
