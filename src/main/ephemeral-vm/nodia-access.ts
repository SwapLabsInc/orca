import { app } from 'electron'
import { createHash } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  nodiaAccess,
  type NodiaAgent
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-access'
import { canUseRepoWideTrust } from '#shared/workspace-setup/hooks/orca-hook-trust-entries'
import { getCommittedStoreTrustedOrcaHooks } from '../runtime/client/mutate-trusted-orca-hooks'
import { getSelectedClaudeAccountIdForTarget } from '../claude-accounts/selection/runtime-selection'
import { getSelectedCodexAccountIdForTarget } from '../codex-accounts/account-management/runtime-selection'
import { stageCredentialFile } from '../credentials/credential-file-io'
import { requireRepoLocalGitRoute } from '../workspaces/execution-host/repo-execution-host'
import { isPlainRecord } from '#shared/validation/plain-record'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { z } from 'zod'
import { readRemoteUrl } from '../git/remotes/remote-url-read-cache'
import type { Store } from '../persistence/loading-store/store'
import { callNodia } from './nodia-client'
import { defaultLoginIdentities, selectedLogin } from './nodia-login'

function digest(values: unknown[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}

function selected(store: Store) {
  const settings = store.getSettings()
  return {
    claude: getSelectedClaudeAccountIdForTarget(settings),
    codex: getSelectedCodexAccountIdForTarget(settings)
  }
}

async function scope(store: Store, repoId: string, provider: string) {
  const repo = store.getRepo(repoId)
  if (!repo) {
    throw new Error('Missing local project')
  }
  requireRepoLocalGitRoute(repo)
  const origin = await readRemoteUrl({ repoPath: repo.path }, 'origin')
  const ids = selected(store)
  const identities = await defaultLoginIdentities(ids)
  const key = digest(['luxor', provider, repoId, repo.path, origin])
  const canRemember =
    !!origin &&
    canUseRepoWideTrust(getCommittedStoreTrustedOrcaHooks(store), store.getRepos(), repoId)
  return {
    file: join(app.getPath('userData'), `nodia-access-${key}.json`),
    revision: digest([key, ids, identities, canRemember]),
    canRemember
  }
}

// Older builds stored a choice per agent. One agent alone must never be read as both.
const remembered = lazyZodSchema(() =>
  z.object({ revision: z.string(), claude: z.literal(true), codex: z.literal(true) })
)

export async function preferences(store: Store, repoId: string, provider: string) {
  const { file, revision, canRemember } = await scope(store, repoId, provider)
  let share = false
  if (canRemember) {
    try {
      share = remembered.parse(JSON.parse(await readFile(file, 'utf8'))).revision === revision
    } catch {
      // Missing or invalid preferences never authorize a login.
    }
  }
  return { access: { share, revision } }
}

export async function connectLogin(
  store: Store,
  target: { workspaceId: string },
  expected: string,
  agent: NodiaAgent,
  current: () => Promise<boolean>
) {
  const id = selected(store)[agent]
  const login = await selectedLogin(store, agent, id)
  if (!(await current()) || selected(store)[agent] !== id) {
    throw new Error('Selection changed')
  }
  // Nothing to share: this agent has no login on this computer.
  if (!login) {
    return false
  }
  const reply = await callNodia(
    { method: 'credentials.install', target, expected, login, acceptCredentialAccess: true },
    60_000
  )
  if (
    !reply.ok ||
    !reply.result ||
    typeof reply.result !== 'object' ||
    !('verified' in reply.result) ||
    reply.result.verified !== true
  ) {
    throw new Error('Could not verify login')
  }
  return true
}

export async function provisionLogins(
  store: Store,
  repoId: string,
  input: unknown,
  data: unknown,
  signal?: AbortSignal
) {
  const access = nodiaAccess.parse(input)
  if (!isPlainRecord(data)) {
    throw new Error('Missing VM identity')
  }
  const { workspaceId, id, accessScope } = data
  if (
    typeof workspaceId !== 'string' ||
    typeof id !== 'string' ||
    typeof accessScope !== 'string'
  ) {
    throw new Error('Missing VM identity')
  }
  const grant = await scope(store, repoId, accessScope)
  if (signal?.aborted || grant.revision !== access.revision) {
    throw new Error('Approval changed')
  }
  const { revision } = grant
  await (access.share && grant.canRemember
    ? stageCredentialFile(grant.file, JSON.stringify({ revision, claude: true, codex: true }))
    : rm(grant.file, { force: true }))
  const failed: string[] = []
  for (const agent of access.share ? (['claude', 'codex'] as const) : []) {
    try {
      // An agent that was never signed in is skipped without a warning.
      await connectLogin(store, { workspaceId }, id, agent, async () => {
        const latest = await scope(store, repoId, accessScope)
        return !signal?.aborted && latest.revision === grant.revision
      })
    } catch {
      failed.push(agent === 'claude' ? 'Claude Code' : 'Codex')
    }
  }
  return failed
}
