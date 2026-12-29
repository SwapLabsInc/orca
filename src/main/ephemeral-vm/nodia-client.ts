import { app } from 'electron'
import { homedir } from 'node:os'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { z } from 'zod'
import { runProcess } from '@orca/process-host'
import { nodiaPaths } from '#shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipe-process'

export function appNodiaPaths() {
  return nodiaPaths(process.resourcesPath, app.isPackaged ? undefined : app.getAppPath())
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
    args: [appNodiaPaths().ORCA_NODIA_CLI, 'rpc'],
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
