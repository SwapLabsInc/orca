import type { OrcaVmRecipe } from '../../workspace-setup/orca-yaml-hook-types'

export const luxorRecipeId = 'orca-luxor'

export function isNodiaRecipeId(id: string | null | undefined): boolean {
  return id === luxorRecipeId || id === 'nodia-tenki'
}

// Resolve the current app's path at execution time, including after an AppImage remount.
const command = 'node "$ORCA_NODIA_RECIPE"'
export const luxorRecipe: OrcaVmRecipe = {
  id: luxorRecipeId,
  name: 'Luxor',
  description: 'Tenki Cloud via Nodia',
  create: command,
  suspend: command,
  resume: command,
  destroy: command
}
