import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { NodiaAgent } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-access'
import type { Store } from '../persistence/loading-store/store'
import { getClaudeProfileRouter } from '../claude-accounts/profiles/routing/claude-profile-installed-router'
import { isClaudeFolderLoginForAccount } from '../claude-accounts/selection/observed-claude-managed-login'
import {
  claudeStateFileAsync,
  readClaudeFolderLoginAsync
} from '../claude-accounts/sign-in/claude-account-folder'
import {
  readClaudeOAuthCredentials,
  resolveClaudeOAuthCredentialReadOptions
} from '../rate-limits/providers/claude/claude-oauth-credentials'
import { getSystemCodexHomePath } from '../codex/configuration/homes/codex-home-path-resolution'
import { CodexManagedHomePath } from '../codex-accounts/managed-homes/codex-managed-home-path'
import {
  readCodexAuthIdentity,
  readCodexJwtExpiryMs
} from '../codex-accounts/credentials/codex-auth-identity'
import {
  hasStoredCodexSubscription,
  readMatchedNamedCodexLogin
} from '../codex-accounts/credentials/managed-codex-auth-readiness'

function unavailable(): never {
  throw new Error('Sign in to the selected Orca account before sharing it.')
}

export async function defaultLoginIdentities(ids: Record<NodiaAgent, string | null>) {
  const [claude, codex] = await Promise.all([
    ids.claude
      ? undefined
      : getClaudeProfileRouter()
          ?.systemDefaultLoginAsync()
          .catch(() => null),
    ids.codex
      ? undefined
      : readFile(join(getSystemCodexHomePath(), 'auth.json'), 'utf8')
          .then(readCodexAuthIdentity)
          .catch(() => null)
  ])
  return [
    claude?.email,
    claude?.claudeUser?.id,
    claude?.organizationUuid,
    codex?.email,
    codex?.providerAccountId,
    codex?.chatgptUserId
  ]
}

async function claudeLogin(id: string | null) {
  const router = getClaudeProfileRouter()
  if (!router || (router.selectedProfile()?.accountId ?? null) !== id) {
    return unavailable()
  }
  const route = await router.prepareLaunch()
  const account = id ? router.savedAccount(id) : null
  if (account?.signedOutAt) {
    return null
  }
  if (id && (!account || account.managedAuthRuntime === 'wsl')) {
    return unavailable()
  }
  if (
    route.provenance !== (id ? `profile:${id}` : 'system') &&
    !(id && route.provenance === 'system' && router.coveredBySystemDefault(id))
  ) {
    return unavailable()
  }
  const state = await claudeStateFileAsync(
    route.envPatch.CLAUDE_CONFIG_DIR ?? router.userConfigDir(),
    router.userHome
  )
  const login = await readClaudeFolderLoginAsync(state)
  if (!login) {
    return null
  }
  if (account && !isClaudeFolderLoginForAccount(router.savedAccounts(), account, login)) {
    return unavailable()
  }
  const options = resolveClaudeOAuthCredentialReadOptions(route)
  const auth = await readClaudeOAuthCredentials(options)
  const latest = await readClaudeFolderLoginAsync(state)
  if (
    !auth.token ||
    (auth.scopes && !auth.scopes.includes('user:inference')) ||
    !auth.accessTokenExpiresAt ||
    auth.accessTokenExpiresAt <= Date.now() ||
    auth.unavailable ||
    latest?.email !== login.email ||
    latest.organizationUuid !== login.organizationUuid ||
    latest.claudeUser?.id !== login.claudeUser?.id ||
    router.preparation().configDir !== route.configDir
  ) {
    return unavailable()
  }
  return {
    agent: 'claude' as const,
    email: login.email,
    accountUuid: login.claudeUser?.id,
    organizationUuid: login.organizationUuid ?? undefined,
    accessToken: auth.token,
    scopes: auth.scopes,
    expiresAt: auth.accessTokenExpiresAt,
    subscriptionType: auth.planType?.split('_')[0]
  }
}

async function codexLogin(store: Store, id: string | null) {
  const account = id ? store.getSettings().codexManagedAccounts.find((a) => a.id === id) : undefined
  if (account?.signedOutAt) {
    return null
  }
  if (id && (!account || account.managedHomeRuntime === 'wsl')) {
    return unavailable()
  }
  const home = account
    ? await new CodexManagedHomePath().readHostOwnership(account.managedHomePath, account.id)
    : getSystemCodexHomePath()
  if (!home) {
    return unavailable()
  }
  const raw = await readFile(join(home, 'auth.json'), 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  // An API key is not a login that can be shared.
  if (raw === null || !hasStoredCodexSubscription(raw)) {
    return null
  }
  const identity = account ? readMatchedNamedCodexLogin(raw, account) : readCodexAuthIdentity(raw)
  if (!identity?.email || !identity.providerAccountId) {
    return unavailable()
  }
  const { tokens } = z
    .object({ tokens: z.object({ access_token: z.string().min(1), id_token: z.string().min(1) }) })
    .parse(JSON.parse(raw))
  const expiry = readCodexJwtExpiryMs(tokens.access_token)
  if (!expiry || expiry <= Date.now()) {
    return unavailable()
  }
  return {
    agent: 'codex' as const,
    email: identity.email,
    accountId: identity.providerAccountId,
    accessToken: tokens.access_token,
    idToken: tokens.id_token
  }
}

// Only these short-lived fields cross the Nodia stdin boundary. Never copy the complete login store.
// Null when this computer has no such login. A login that exists and cannot be used throws.
export function selectedLogin(store: Store, agent: NodiaAgent, id: string | null) {
  return agent === 'claude' ? claudeLogin(id) : codexLogin(store, id)
}
