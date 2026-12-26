import type { OrchestrationDbConnection } from './orchestration-db'

/** Where one remote worker landed, and which coordinator terminal sent it. */
export type DelegatedWorktreePlacementRow = {
  dispatch_id: string
  environment_id: string
  remote_worktree_id: string
  creator_handle: string | null
  creator_pane_key: string | null
}

/**
 * Where each remote worker landed, and which coordinator terminal sent it.
 *
 * Settled Dispatches are included on purpose: a released worker keeps its
 * workspace, and its card should not jump out of the tree when it finishes.
 * Newest first, so the cap keeps the most recent placements.
 */
export function listDelegatedWorktreePlacements(
  connection: OrchestrationDbConnection,
  limit: number
): DelegatedWorktreePlacementRow[] {
  const rows = connection.db
    .prepare(
      `SELECT fd.dispatch_id, fd.environment_id, fd.remote_worktree_id,
              dc.creator_handle, dc.creator_pane_key
       FROM federated_dispatches fd
       INNER JOIN dispatch_contexts dc ON dc.id = fd.dispatch_id
       WHERE fd.remote_worktree_id IS NOT NULL
       ORDER BY fd.rowid DESC
       LIMIT ?`
    )
    .all(limit)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the SELECT list names exactly these five columns.
  return rows as DelegatedWorktreePlacementRow[]
}
