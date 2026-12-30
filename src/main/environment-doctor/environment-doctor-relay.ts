import { z } from 'zod'
import { tuiAgentDisplayName } from '#shared/agent-launch/catalog/tui-agent-display-names'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import type { EnvironmentDoctorCheck } from '#shared/workspace-setup/environment-doctor/environment-doctor-types'
import {
  check,
  PROBE_TIMEOUT_MS,
  runSafely,
  type EnvironmentDoctorDeps
} from './environment-doctor-check'

const bin = '/usr/local/bin/'
const report = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    checks: z.array(
      z.object({
        id: z.enum(['git.fetch', 'git.push']),
        status: z.enum(['pass', 'warn', 'fail']),
        message: z.string().max(500),
        remediation: z.string().max(500).optional()
      })
    )
  })
)

// Nodia's own words about Git in its VM, where a push goes through a relay that refuses a probe.
async function gitChecks(deps: EnvironmentDoctorDeps, cwd: string) {
  if (!(await deps.exists(`${bin}nodia-doctor`))) {
    // A VM from before that check only has the relay, which cannot tell.
    return (await deps.exists(`${bin}nodia-git-check`))
      ? [check('git', 'git.push', 'warn', 'The Git relay could not verify push access.')]
      : []
  }
  const result = await runSafely(deps, `${bin}nodia-doctor`, [], { cwd, timeoutMs: 35_000 })
  try {
    return report
      .parse(JSON.parse(result.stdout))
      .checks.map(({ id, status, message, remediation }) =>
        check('git', id, status, message, remediation ? { remediation } : undefined)
      )
  } catch {
    // Never include arbitrary guest output in the health report.
    return [
      check('git', 'git.fetch', 'fail', 'Could not verify the Git relay.', {
        remediation: 'Check the Luxor setup and retry.'
      }),
      check('git', 'git.push', 'warn', 'The Git relay could not verify push access.')
    ]
  }
}

// Both CLIs can report a login as present after a shared one has expired. Nodia's probe knows.
async function loginCheck(deps: EnvironmentDoctorDeps, cwd: string, entry: EnvironmentDoctorCheck) {
  const agent = /^agent\.(claude|codex)$/.exec(entry.id)?.[1]
  if (!agent || !(await deps.exists(`${bin}nodia-auth-status`))) {
    return entry
  }
  const { code, timedOut } = await runSafely(deps, `${bin}nodia-auth-status`, [agent], {
    cwd,
    timeoutMs: PROBE_TIMEOUT_MS
  })
  if (code === 0 || code === 1 || timedOut) {
    return entry
  }
  const name = tuiAgentDisplayName(agent) ?? agent
  return code === 65
    ? check('agents', entry.id, 'warn', `The shared ${name} login has expired.`, {
        remediation: 'Reconnect the login from the VM’s menu under Luxor VMs in Settings.'
      })
    : check('agents', entry.id, 'warn', `Could not verify the ${name} login.`, {
        remediation: 'Check the login inside the VM or reconnect the account.'
      })
}

/**
 * In a Luxor VM, what Nodia knows about Git and shared logins replaces what Orca's probes found.
 * Both lists are changed in place.
 */
export async function applyNodiaChecks(
  deps: EnvironmentDoctorDeps,
  checkout: { kind: string; root?: string; commonDir?: string },
  agents: EnvironmentDoctorCheck[],
  git: EnvironmentDoctorCheck[]
): Promise<void> {
  if (deps.platform !== 'linux') {
    return
  }
  const cwd = checkout.root ?? '/'
  const [told, logins] = await Promise.all([
    // Only the VM's own checkout goes through the relay.
    checkout.commonDir === '/workspace/.git' ? gitChecks(deps, cwd) : [],
    Promise.all(agents.map((entry) => loginCheck(deps, cwd, entry)))
  ])
  agents.splice(0, agents.length, ...logins)
  const ids = new Set(told.map((entry) => entry.id))
  // The relay refuses Orca's dry-run push whatever the access, so that row never stands beside
  // Nodia's word on the fetch. A report that tells nothing leaves Orca's own rows in.
  if (ids.has('git.fetch')) {
    ids.add('git.push')
  }
  git.splice(0, git.length, ...git.filter((entry) => !ids.has(entry.id)), ...told)
}
