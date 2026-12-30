import {
  isNodiaRecipeId,
  luxorRecipeId
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import { isNodiaSize, type NodiaSize } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-size'
import { isTrustedNodiaSender } from '../../ephemeral-vm/nodia-sender-trust'
import { provisionLogins } from '../../ephemeral-vm/nodia-access'
import type { NodiaAccess } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-access'
import type { IpcMainInvokeEvent } from 'electron'
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import type { Store } from '../../persistence/loading-store/store'
import { getEphemeralVmRecipeResultConnection } from '../../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipes'
import {
  getEphemeralVmRecipeResultWarnings,
  type EphemeralVmRecipeResultWarning
} from '../../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipe-diagnostics'
import { redactEphemeralVmRecipeDiagnosticText } from '../../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipe-diagnostic-redaction'
import { getProvisionedRootRecipeRepoUrl } from '../../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipe-repo-url'
import { updateEphemeralVmRuntimeStatus } from '../../../shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtime-store'
import {
  requireEphemeralVmRecipeResult,
  type EphemeralVmProvisionedRuntimeRecord
} from '../../../shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtimes'
import { addEnvironmentFromPairingCode } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  redactRuntimeEnvironment,
  type PublicKnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  cleanupEphemeralVmRuntime,
  provisionEphemeralVmRuntime
} from '../../ephemeral-vm/runtime-service'
import { connectRuntimeOwnedSshTarget } from '../../ephemeral-vm/runtime-ssh'
import { getRecipeRepo, resolveRecipeWithSourceForRepo } from './ephemeral-vm-recipe-context'
import {
  canUseRepoWideTrust,
  isOrcaHookContentApproved
} from '../../../shared/workspace-setup/hooks/orca-hook-trust-entries'
import { getVmRecipeTrustContent } from '../../../shared/workspace-setup/hooks/orca-hook-vm-recipe-config'
import { hashOrcaHookTrustContent } from '../../workspace-hooks/created-worktree-setup-trust'
import { getCommittedStoreTrustedOrcaHooks } from '../../runtime/client/mutate-trusted-orca-hooks'
import type { PluginService } from '../../plugins/plugin-service'
import { getApprovedPluginVmRecipes } from '../../plugins/contributions/plugin-approved-vm-recipes'
import { resolveProvisionedRootSource } from '../../ephemeral-vm/provisioned-root-source'
import { resolveProjectRuntimeContext } from '../../runtime/project-context/project-runtime-context-resolver'
import { getRuntimeEnvironmentRegistryRoot } from '../../runtime/environments/catalog/runtime-environment-registry-root'
import {
  ephemeralVmFailure,
  pickEphemeralVmFailureCode,
  type EphemeralVmFailure
} from '../../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-failure-copy'
import { errorMessage } from '../../../shared/errors/error-message'

export type EphemeralVmProvisionIpcResult =
  | {
      ok: true
      connectionType: 'orca-server'
      runtime: EphemeralVmProvisionedRuntimeRecord
      environment: PublicKnownRuntimeEnvironment
      stderr: string
      warnings: EphemeralVmRecipeResultWarning[]
    }
  | {
      ok: true
      connectionType: 'ssh'
      runtime: EphemeralVmProvisionedRuntimeRecord
      sshTargetId: string
      /** The managed Orca server the host runs; its workspace lives there. */
      environmentId?: string
      expectedRefHead?: string
      stderr: string
      warnings: EphemeralVmRecipeResultWarning[]
    }
  | ({
      ok: false
      stderr: string
      stdout: string
    } & EphemeralVmFailure)

export type EphemeralVmProvisionIpcArgs = {
  nodiaSize?: NodiaSize
  nodiaApproval?: string
  nodiaAccess?: NodiaAccess
  repoId: string
  recipeId: string
  workspaceName?: string
  projectId?: string
  workspaceId?: string
  branch?: string
  ref?: string
  provisionId?: string
  approvedRecipeHash?: string
}

const activeProvisionControllers = new Map<string, AbortController>()

export function cancelEphemeralVmProvision(provisionId: string): { cancelled: boolean } {
  const controller = activeProvisionControllers.get(provisionId)
  if (!controller) {
    return { cancelled: false }
  }
  controller.abort()
  activeProvisionControllers.delete(provisionId)
  return { cancelled: true }
}

async function canShareNodiaLogin(event: IpcMainInvokeEvent, source: string, recipeId: string) {
  return source === 'builtin' && recipeId === luxorRecipeId && (await isTrustedNodiaSender(event))
}

export async function handleEphemeralVmProvision(
  event: IpcMainInvokeEvent,
  args: EphemeralVmProvisionIpcArgs,
  store: Store,
  pluginService?:
    | PluginService
    | (() => PluginService | undefined | Promise<PluginService | undefined>)
): Promise<EphemeralVmProvisionIpcResult> {
  const repo = getRecipeRepo(store, args.repoId)
  if (!repo.ok) {
    return provisionFailure(repo.failure)
  }
  const controller = args.provisionId ? new AbortController() : null
  if (args.provisionId && controller) {
    activeProvisionControllers.set(args.provisionId, controller)
  }
  const sendProvisionEvent = (stream: 'stdout' | 'stderr', chunk: string): void => {
    if (!args.provisionId) {
      return
    }
    event.sender.send('ephemeralVm:provisionEvent', {
      provisionId: args.provisionId,
      stream,
      chunk: redactEphemeralVmRecipeDiagnosticText(chunk)
    })
  }
  // Retain cancellation registration until every signal-consuming provisioning phase settles.
  try {
    const resolvedPluginService =
      args.recipeId === luxorRecipeId
        ? undefined
        : typeof pluginService === 'function'
          ? await pluginService()
          : pluginService
    if (controller?.signal.aborted) {
      return provisionFailure(ephemeralVmFailure('provisionCancelled'))
    }
    const resolved = await resolveRecipeWithSourceForRepo(
      repo.repo.path,
      args.recipeId,
      await getApprovedPluginVmRecipes(resolvedPluginService)
    )
    if (controller?.signal.aborted) {
      return provisionFailure(ephemeralVmFailure('provisionCancelled'))
    }
    if (!resolved) {
      return provisionFailure(ephemeralVmFailure('recipeNotFound', { recipeId: args.recipeId }))
    }
    const { recipe } = resolved
    if (resolved.source === 'repo') {
      const committedTrust = getCommittedStoreTrustedOrcaHooks(store)
      const currentHash = hashOrcaHookTrustContent(getVmRecipeTrustContent(resolved.repoHooks))
      const repoTrusted = canUseRepoWideTrust(committedTrust, store.getRepos(), repo.repo.id)
      const hashApproved =
        args.approvedRecipeHash === currentHash &&
        isOrcaHookContentApproved(committedTrust, repo.repo.id, 'vmRecipe', currentHash)
      if (!repoTrusted && !hashApproved) {
        return provisionFailure(
          ephemeralVmFailure('recipeTrustMismatch', { recipeId: args.recipeId })
        )
      }
    }
    let recipeRepoUrl = repo.repo.gitRemoteIdentity?.remoteUrl
    let sourceRef = args.ref
    let expectedRefHead: string | undefined
    if (recipe.checkoutMode === 'provisioned-root') {
      const source = await resolveProvisionedRootSource(
        store,
        repo.repo,
        args.ref,
        controller?.signal
      )
      if (controller?.signal.aborted) {
        return provisionFailure(ephemeralVmFailure('provisionCancelled'))
      }
      if (!source) {
        return provisionFailure(
          args.ref
            ? ephemeralVmFailure('startRefUnresolved', { ref: args.ref })
            : ephemeralVmFailure('defaultStartRefUnresolved')
        )
      }
      sourceRef = source.ref
      expectedRefHead = source.head
      recipeRepoUrl = source.remoteUrl ?? recipeRepoUrl
    }
    const repoUrl = getProvisionedRootRecipeRepoUrl(recipe.checkoutMode, recipeRepoUrl)
    // Built-in provisioning uses desktop credentials and needs no project secrets.
    const projectCtx =
      resolved.source === 'builtin'
        ? null
        : await resolveProjectRuntimeContext({
            store,
            repoId: repo.repo.id,
            projectId: args.projectId,
            principal: { kind: 'user-terminal' },
            stage: 'build',
            timeoutMs: 5_000
          })
    const extraEnv = recipeEnvironment(
      recipe.id,
      projectCtx?.env ?? {},
      args,
      resolved.source === 'builtin',
      resolved.source === 'builtin' &&
        canUseRepoWideTrust(
          getCommittedStoreTrustedOrcaHooks(store),
          store.getRepos(),
          repo.repo.id
        )
    )
    if (!extraEnv) {
      return provisionFailure({ error: 'Invalid Luxor VM size or setup approval.' })
    }
    const result = await provisionEphemeralVmRuntime({
      userDataPath: getAppEnvironment().getPath('userData'),
      repoPath: repo.repo.path,
      repoId: repo.repo.id,
      recipe,
      ...(Object.keys(extraEnv).length > 0 ? { extraEnv } : {}),
      projectId: args.projectId,
      workspaceId: args.workspaceId,
      workspaceName: args.workspaceName,
      ...(repoUrl ? { repoUrl } : {}),
      ...(args.branch ? { branch: args.branch } : {}),
      ...(sourceRef ? { ref: sourceRef } : {}),
      ...(expectedRefHead ? { expectedRefHead } : {}),
      ...(controller ? { signal: controller.signal } : {}),
      onStdout: (chunk) => sendProvisionEvent('stdout', chunk),
      onStderr: (chunk) => sendProvisionEvent('stderr', chunk)
    })
    if (!result.ok) {
      return {
        ok: false,
        error: result.start.error,
        ...pickEphemeralVmFailureCode(result.start),
        stdout: redactEphemeralVmRecipeDiagnosticText(result.start.stdout),
        stderr: redactEphemeralVmRecipeDiagnosticText(result.start.stderr)
      }
    }
    const connection = getEphemeralVmRecipeResultConnection(result.start.result)
    if (connection.type === 'ssh') {
      try {
        const warnings = getEphemeralVmRecipeResultWarnings(result.start.result)
        if (args.nodiaAccess && (await canShareNodiaLogin(event, resolved.source, recipe.id))) {
          const failed = await provisionLogins(
            store,
            repo.repo.id,
            args.nodiaAccess,
            result.start.result.userData,
            controller?.signal
          ).catch(() => ['Account sharing'])
          if (failed.length) {
            warnings.push({
              id: 'nodia-login',
              message: `${failed.join(', ')} could not be verified. Reconnect the selected account under Virtual machines → Work & checkpoints.`
            })
          }
        }
        const ssh = await connectRuntimeOwnedSshTarget({
          runtimeId: result.runtime.id,
          connection
        })
        const runtime = requireEphemeralVmRecipeResult(
          updateEphemeralVmRuntimeStatus(
            getAppEnvironment().getPath('userData'),
            result.runtime.id,
            {
              sshTargetId: ssh.targetId,
              runtimeEnvironmentId: ssh.environmentId
            }
          )
        )
        return {
          ok: true,
          connectionType: 'ssh',
          runtime,
          sshTargetId: ssh.targetId,
          environmentId: ssh.environmentId,
          ...(expectedRefHead ? { expectedRefHead } : {}),
          stderr: redactEphemeralVmRecipeDiagnosticText(result.start.stderr),
          warnings
        }
      } catch (error) {
        await cleanupEphemeralVmRuntime({
          userDataPath: getAppEnvironment().getPath('userData'),
          repoPath: repo.repo.path,
          recipe,
          runtimeId: result.runtime.id
        }).catch(() => undefined)
        return {
          ok: false,
          error: errorMessage(error),
          stdout: redactEphemeralVmRecipeDiagnosticText(result.start.stdout),
          stderr: redactEphemeralVmRecipeDiagnosticText(result.start.stderr)
        }
      }
    }

    let environment: Awaited<ReturnType<typeof addEnvironmentFromPairingCode>>
    try {
      environment = await addEnvironmentFromPairingCode(getRuntimeEnvironmentRegistryRoot(), {
        name: buildEphemeralEnvironmentName(repo.repo.displayName, result.runtime.id),
        pairingCode: connection.pairingCode,
        source: 'ephemeral-vm'
      })
    } catch (error) {
      await cleanupEphemeralVmRuntime({
        userDataPath: getAppEnvironment().getPath('userData'),
        repoPath: repo.repo.path,
        recipe,
        runtimeId: result.runtime.id
      }).catch(() => undefined)
      return {
        ok: false,
        error: errorMessage(error),
        stdout: redactEphemeralVmRecipeDiagnosticText(result.start.stdout),
        stderr: redactEphemeralVmRecipeDiagnosticText(result.start.stderr)
      }
    }
    const runtime = requireEphemeralVmRecipeResult(
      updateEphemeralVmRuntimeStatus(getAppEnvironment().getPath('userData'), result.runtime.id, {
        runtimeEnvironmentId: environment.id
      })
    )
    return {
      ok: true,
      connectionType: 'orca-server',
      runtime,
      environment: redactRuntimeEnvironment(environment),
      stderr: redactEphemeralVmRecipeDiagnosticText(result.start.stderr),
      warnings: getEphemeralVmRecipeResultWarnings(result.start.result)
    }
  } finally {
    if (args.provisionId) {
      activeProvisionControllers.delete(args.provisionId)
    }
  }
}

function recipeEnvironment(
  recipeId: string,
  env: Record<string, string>,
  { nodiaSize: size, nodiaApproval: approval }: EphemeralVmProvisionIpcArgs,
  builtin: boolean,
  trustedRepository: boolean
) {
  if (!isNodiaRecipeId(recipeId)) {
    return env
  }
  if (size !== undefined && !isNodiaSize(size)) {
    return null
  }
  if (
    builtin &&
    approval !== undefined &&
    (typeof approval !== 'string' || !/^[0-9a-f]{64}$/.test(approval))
  ) {
    return null
  }
  return {
    ...env,
    ORCA_NODIA_SIZE: size ?? (recipeId === 'nodia-tenki' ? 'medium' : ''),
    ORCA_NODIA_TRUSTED: trustedRepository ? '1' : '',
    ...(builtin ? { ORCA_NODIA_APPROVAL: approval ?? '' } : {})
  }
}

function buildEphemeralEnvironmentName(repoName: string, runtimeId: string): string {
  return `${repoName} VM ${runtimeId.slice(-8)}`
}

function provisionFailure(failure: EphemeralVmFailure): EphemeralVmProvisionIpcResult {
  return { ok: false, ...failure, stdout: '', stderr: '' }
}
