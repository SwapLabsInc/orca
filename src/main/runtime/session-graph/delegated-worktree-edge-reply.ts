// SwapLabs fork (#4): every graph sync also tells the sidebar which delegated remote worker nests
// under which coordinator.

import type { RuntimeSyncWindowGraphResult } from '#shared/remote-runtime/session-graph/runtime-session-contracts'
import { listDelegatedWorktreePlacements } from '../orchestration/db/delegated-worktree-placement-row'
import { RuntimeDelegatedWorktreeEdgeProjection } from '../runtime-delegated-worktree-edge-projection'
import type { WindowGraphDeps } from './window-graph-contract'

export function withDelegatedWorktreeEdges(
  { orchestration, records }: Pick<WindowGraphDeps, 'orchestration' | 'records'>,
  reply: RuntimeSyncWindowGraphResult
): RuntimeSyncWindowGraphResult {
  const projection = new RuntimeDelegatedWorktreeEdgeProjection({
    listPlacements: (limit) => {
      const db = orchestration.getOrchestrationDbIfAvailable()
      return db ? listDelegatedWorktreePlacements(db, limit) : null
    },
    getWorktreeId: (handle) => records.getTerminalWorktreeIdForHandle(handle),
    getHandleForPaneKey: (paneKey) => records.getTerminalHandleForPaneKey(paneKey)
  })
  return { ...reply, ...projection.buildSyncWindowGraphFields() }
}
