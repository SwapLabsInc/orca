import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import type { EnvironmentDoctorCheck } from '#shared/workspace-setup/environment-doctor/environment-doctor-types'
import { check, runSafely, type EnvironmentDoctorDeps } from './environment-doctor-check'

const RELAY_CHECK = '/usr/local/bin/nodia-git-check'

const relayResult = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    fetch: z.enum(['ok', 'failed', 'changed']),
    push: z.enum(['allowed', 'denied', 'unknown'])
  })
)

export async function checkGitRelay(
  deps: EnvironmentDoctorDeps,
  cwd: string,
  commonDir: string,
  remote: string
): Promise<EnvironmentDoctorCheck[] | null> {
  if (
    deps.platform !== 'linux' ||
    commonDir !== '/workspace/.git' ||
    remote !== 'origin' ||
    !(await deps.exists(RELAY_CHECK))
  ) {
    return null
  }

  const result = await runSafely(deps, RELAY_CHECK, [], {
    cwd,
    timeoutMs: 35_000,
    guardGitPrompts: true
  })
  const failure = (message: string, remediation: string) => [
    check('git', 'git.fetch', 'fail', message, { remediation })
  ]
  let report: z.infer<typeof relayResult> | undefined
  if (result.code === 0 && !result.timedOut) {
    try {
      report = relayResult.parse(JSON.parse(result.stdout))
    } catch {
      // Never include arbitrary guest output in the health report.
    }
  }
  if (!report) {
    return failure('Could not verify the Git relay.', 'Check the Nodia installation and retry.')
  }
  if (report.fetch === 'changed') {
    return failure(
      'The origin URL differs from the repository linked to this VM.',
      'Restore the original fetch and push URLs or create a VM for the new repository.'
    )
  }
  if (report.fetch === 'failed') {
    return failure(
      'The Git relay could not fetch from origin.',
      'Check the AgentBox connection and repository access on the host.'
    )
  }
  const fetch = check('git', 'git.fetch', 'pass', 'Origin is reachable through the Git relay.')
  switch (report.push) {
    case 'allowed':
      return [
        fetch,
        check(
          'git',
          'git.push',
          'pass',
          'GitHub reports repository write access. Relay and branch rules still apply.'
        )
      ]
    case 'denied':
      return [
        fetch,
        check('git', 'git.push', 'fail', 'GitHub reports no repository write access.', {
          remediation: 'Check the GitHub account and repository permissions on the host.'
        })
      ]
    case 'unknown':
      return [
        fetch,
        check('git', 'git.push', 'warn', 'The Git relay could not verify push access.')
      ]
  }
}
