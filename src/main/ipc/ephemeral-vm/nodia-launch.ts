import type { IpcMainInvokeEvent } from 'electron'
import type { EphemeralVmRecipeResultWarning } from '#shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipe-diagnostics'
import { isPlainRecord } from '#shared/validation/plain-record'
import { canUseRepoWideTrust } from '#shared/workspace-setup/hooks/orca-hook-trust-entries'
import { provisionLogins } from '../../ephemeral-vm/nodia-access'
import type { Store } from '../../persistence/loading-store/store'
import { getCommittedStoreTrustedOrcaHooks } from '../../runtime/client/mutate-trusted-orca-hooks'
import { isFullTrustUIRendererMainFrame } from '../ui'

/** What creating a Luxor VM adds to a recipe's create. Nothing for any other recipe. */
export function nodiaLaunch(
  event: IpcMainInvokeEvent,
  args: { nodia?: unknown },
  store: Store,
  source: string,
  repoId: string
) {
  if (source !== 'builtin') {
    return undefined
  }
  const { size, approval, awayMs, access } = isPlainRecord(args.nodia) ? args.nodia : {}
  const trustedRepository =
    canUseRepoWideTrust(getCommittedStoreTrustedOrcaHooks(store), store.getRepos(), repoId) ||
    undefined
  return {
    // Nodia checks the size, and refuses before any charge when the approval no longer fits its plan.
    create: {
      extraEnv: {
        ORCA_NODIA_LAUNCH: JSON.stringify({ size, approval, awayMs, trustedRepository })
      }
    },
    async shareLogins(
      created: { userData?: unknown },
      signal?: AbortSignal
    ): Promise<EphemeralVmRecipeResultWarning[]> {
      if (!access || !isFullTrustUIRendererMainFrame(event)) {
        return []
      }
      const failed = await provisionLogins(store, repoId, access, created.userData, signal).catch(
        () => ['Account sharing']
      )
      return failed.length
        ? [
            {
              id: 'nodia-login',
              message: `${failed.join(', ')} could not be verified. Reconnect the login from the VM’s menu under Luxor VMs in Settings.`
            }
          ]
        : []
    }
  }
}
