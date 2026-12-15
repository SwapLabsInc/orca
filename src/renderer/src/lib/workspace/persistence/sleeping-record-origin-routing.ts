// SwapLabs fork: the session split's options for routing a sleeping record by its own capture
// (sleeping-record-origin-host.ts), kept out of workspace-session-host-persistence.ts so that file
// stays within max-lines. Separate from the origin module, which the split itself imports.

import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import type { WorkspaceSessionState } from '../../../../../shared/workspace-session/workspace-session-state-types'
import { indexWorkspaceRuntimeHostOwnership } from '../ownership/workspace-runtime-host-ownership'
import {
  buildSleepingRecordOriginHosts,
  type SleepingRecordOriginHosts
} from './sleeping-record-origin-host'
import type { HostPersistenceState } from './workspace-session-host-entries-write'

/** The origin id spaces this client's catalogs name, read only when a record carries a stamp to look up. */
export function sleepingOriginSplitOptions(
  payload: Pick<WorkspaceSessionState, 'sleepingAgentSessionsByPaneKey'>,
  state: HostPersistenceState
): { sleepingRecordOrigins?: SleepingRecordOriginHosts } {
  const records = Object.values(payload.sleepingAgentSessionsByPaneKey ?? {})
  if (!records.some((record) => record.connectionId)) {
    return {}
  }
  const { runtimeHostIdByWorktreeId } = indexWorkspaceRuntimeHostOwnership(
    selectWorktreesByRepo(state)
  )
  return { sleepingRecordOrigins: buildSleepingRecordOriginHosts(state, runtimeHostIdByWorktreeId) }
}
