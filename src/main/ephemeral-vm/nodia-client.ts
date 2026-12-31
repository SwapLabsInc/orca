import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { z } from 'zod'
import { runProcess } from '@orca/process-host'
import { nodiaCliPath } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe-env'
import {
  luxorRecipe,
  luxorRecipeId
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'

// Luxor's ID is reserved: a repository's recipe of that name never stands in for the bundled one.
export { luxorRecipeId }

function cli(): string {
  const app = getAppEnvironment()
  return nodiaCliPath(process.resourcesPath, app.isPackaged() ? undefined : app.getAppPath())
}

/** Why Nodia cannot be asked anything on this computer, if it cannot. */
export async function nodiaUnavailable(): Promise<'platform' | 'missing' | undefined> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return 'platform'
  }
  // Only Electron's process has a resources folder, and Nodia is in it.
  if (!process.resourcesPath) {
    return 'missing'
  }
  return access(cli()).then(
    () => undefined,
    () => 'missing' as const
  )
}

export async function bundledLuxor() {
  return (await nodiaUnavailable())
    ? null
    : { recipe: luxorRecipe, source: 'builtin' as const, repoHooks: null }
}

const response = lazyZodSchema(() =>
  z.discriminatedUnion('ok', [
    z.object({ version: z.literal(1), ok: z.literal(true), result: z.unknown() }),
    z.object({
      version: z.literal(1),
      ok: z.literal(false),
      error: z.object({ code: z.string(), retryable: z.boolean(), remediation: z.string() })
    })
  ])
)

export async function callNodia(
  request: { method: string; [key: string]: unknown },
  timeoutMs: number,
  signal?: AbortSignal
) {
  const env = { ...process.env }
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  const result = await runProcess({
    program: 'node',
    args: [cli(), 'rpc'],
    cwd: homedir(),
    env,
    input: JSON.stringify({ ...request, version: 1 }),
    signal,
    timeoutMs,
    maxOutputBytes: 1024 * 1024
  })
  const parsed = response.parse(JSON.parse(result.stdout))
  if (parsed.ok && result.code !== 0) {
    throw new Error('Nodia exited before completing the request')
  }
  return parsed
}
