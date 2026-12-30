import type { OrcaVmRecipe } from '../../workspace-setup/orca-yaml-hook-types'

export const luxorRecipeId = 'orca-luxor'

export function isNodiaRecipeId(id: string | null | undefined): boolean {
  return id === luxorRecipeId || id === 'nodia-tenki'
}

/** Luxor VMs have their own list. A failed create and a cleanup keep their only controls in the recipes' list. */
export function inRecipeVmList(
  vm: { recipeId: string; status: string },
  cleanup: boolean
): boolean {
  return !isNodiaRecipeId(vm.recipeId) || vm.status === 'failed' || cleanup
}

// Resolve the current app's path at execution time, including after an AppImage remount.
const command = 'node "$ORCA_NODIA_RECIPE"'
export const luxorRecipe: OrcaVmRecipe = {
  id: luxorRecipeId,
  name: 'Luxor',
  description: 'Cloud VM',
  create: command,
  suspend: command,
  resume: command,
  destroy: command
}
