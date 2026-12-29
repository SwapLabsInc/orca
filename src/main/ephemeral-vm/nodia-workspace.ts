import {
  nodiaWorkspaceRequest,
  nodiaReview,
  type NodiaWorkspaceReply
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-workspace'
import { callNodia } from './nodia-client'

// Long snapshot operations must not queue behind or block other VMs' activity reports.
export async function runNodiaWorkspace(input: unknown): Promise<NodiaWorkspaceReply> {
  const request = nodiaWorkspaceRequest.safeParse(input)
  if (!request.success) {
    return { ok: false }
  }
  const command = request.data
  try {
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
