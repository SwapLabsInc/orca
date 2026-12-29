import {
  nodiaWorkspaceRequest,
  nodiaReview,
  type NodiaWorkspaceReply
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-workspace'
import { app } from 'electron'
import { listEphemeralVmRuntimesAsync } from '#shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtime-store-async'
import { luxorRecipeId } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-recipe'
import type { Store } from '../persistence/loading-store/store'
import { connectLogin, preferences } from './nodia-access'
import { callNodia } from './nodia-client'

// Long snapshot operations must not queue behind or block other VMs' activity reports.
export async function runNodiaWorkspace(
  input: unknown,
  store: Store
): Promise<NodiaWorkspaceReply> {
  const request = nodiaWorkspaceRequest.safeParse(input)
  if (!request.success) {
    return { ok: false }
  }
  const command = request.data
  try {
    if (command.method === 'credentials.preferences') {
      return { ok: true, ...(await preferences(store, command.repoId, command.provider)) }
    }
    if (command.method === 'credentials.reconnect') {
      const current = async () =>
        (await listEphemeralVmRuntimesAsync(app.getPath('userData'))).some(
          (vm) =>
            vm.recipeId === luxorRecipeId &&
            vm.status === 'running' &&
            vm.recipeResult?.userData?.id === command.expected &&
            vm.recipeResult.userData.workspaceId === command.target.workspaceId
        )
      if (!(await current())) {
        return { ok: false, message: 'Refresh the running VM list and try again.' }
      }
      try {
        await connectLogin(store, command.target, command.expected, command.agent, current)
        return { ok: true }
      } catch {
        return {
          ok: false,
          message: 'Could not verify the selected account. Check your Orca login and reconnect.'
        }
      }
    }
    const reply = await callNodia(
      command,
      command.method === 'workspace.review' ? 120_000 : 12 * 60_000
    )
    if (!reply.ok) {
      return { ok: false, message: reply.error.remediation }
    }
    if (command.method === 'workspace.review') {
      return { ok: true, review: nodiaReview.parse(reply.result) }
    }
    return { ok: true }
  } catch {
    return { ok: false }
  }
}
