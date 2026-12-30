import { join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../app-lifecycle/app-environment'
import { isNodiaRecipeId } from './nodia-recipe'

export function nodiaCliPath(resourcesPath: string, devRoot?: string): string {
  return join(devRoot ? join(devRoot, 'dist') : resourcesPath, 'nodia', 'nodia.cjs')
}

/** Where the bundled Nodia is now. VM records run `node "$ORCA_NODIA_RECIPE"`, which is Nodia itself. */
export function nodiaRecipeEnv(recipeId: string): NodeJS.ProcessEnv {
  if (
    !isNodiaRecipeId(recipeId) ||
    !('resourcesPath' in process) ||
    typeof process.resourcesPath !== 'string'
  ) {
    return {}
  }
  const app = hasAppEnvironment() ? getAppEnvironment() : undefined
  const devRoot = app && !app.isPackaged() ? app.getAppPath() : undefined
  return { ORCA_NODIA_RECIPE: nodiaCliPath(process.resourcesPath, devRoot) }
}
