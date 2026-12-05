// SwapLabs fork: the session routing's seams for routing a sleeping record by its own capture
// (sleeping-record-origin-host.ts), kept out of workspace-session-host-persistence.ts so that file
// stays within max-lines. Separate from the origin module, which the split itself imports.

import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { WorkspaceSessionState } from '../../../../../shared/workspace-session/workspace-session-state-types'
import { buildSleepingRecordOriginHosts, type OriginRouting } from './sleeping-record-origin-host'
import type { HostPersistenceState, HostSessionRouting } from './workspace-session-host-persistence'
import { splitWorkspaceSessionByHost, type HostSessionSlices } from './workspace-session-host-split'

export type { OriginCatalogState, OriginRouting } from './sleeping-record-origin-host'

type SplitOptions = NonNullable<Parameters<typeof splitWorkspaceSessionByHost>[2]>

/** The routing, with the origin id spaces this client's catalogs name. */
export function withOrigins(
  hostIdByWorktreeId: HostSessionRouting['hostIdByWorktreeId'],
  claims: HostSessionRouting['claims'],
  state: HostPersistenceState,
  runtimeHostIdByWorktreeId: ReadonlyMap<string, ExecutionHostId | null>
): HostSessionRouting {
  return {
    hostIdByWorktreeId,
    claims,
    sleepingRecordOrigins: buildSleepingRecordOriginHosts(state, runtimeHostIdByWorktreeId)
  }
}

/** splitWorkspaceSessionByHost, routing each sleeping record by the origins `routing` carries. */
export function splitByHost(
  payload: WorkspaceSessionState,
  routing: OriginRouting,
  hostIdByWorktreeId: HostSessionRouting['hostIdByWorktreeId'],
  options: Omit<SplitOptions, 'sleepingRecordOrigins'>
): HostSessionSlices {
  return splitWorkspaceSessionByHost(payload, hostIdByWorktreeId, {
    ...options,
    sleepingRecordOrigins: routing.sleepingRecordOrigins
  })
}
