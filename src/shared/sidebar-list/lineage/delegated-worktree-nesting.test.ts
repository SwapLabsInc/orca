import { describe, expect, it } from 'vitest'
import type { DelegatedWorktreeEdge } from '../../worktree/delegated-worktree-edge'
import type { Worktree } from '../../worktree/types'
import { withDelegatedWorktreeChildren } from './delegated-worktree-nesting'

const REMOTE_HOST = 'runtime:env-1' as const

function worktree(overrides: Partial<Worktree>): Worktree {
  return {
    id: 'repo-1::/r/a',
    repoId: 'repo-1',
    path: '/r/a',
    head: 'abc',
    branch: 'refs/heads/a',
    isBare: false,
    isMainWorktree: false,
    displayName: 'a',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    ...overrides
  }
}

const coordinator = worktree({ id: 'repo-1::/home/alex/orca/coordinator', hostId: 'local' })
const remoteWorker = worktree({
  id: 'repo-remote::/home/ubuntu/orca/worker',
  repoId: 'repo-remote',
  hostId: REMOTE_HOST
})
const COORDINATOR = `local|${coordinator.id}`
const WORKER = `${REMOTE_HOST}|${remoteWorker.id}`

const edge: DelegatedWorktreeEdge = {
  parentWorktreeId: coordinator.id,
  childHostId: REMOTE_HOST,
  childWorktreeId: remoteWorker.id,
  dispatchId: 'ctx_1'
}

/** Identity of each parent the sidebar would draw children under, with those children's ids. */
function nested(
  worktrees: Worktree[],
  lineageParentIdentities?: ReadonlyMap<string, string>
): Record<string, string[]> {
  const children = withDelegatedWorktreeChildren(new Map(), {
    worktrees,
    lineageById: {},
    lineageParentIdentities,
    worktreeMap: new Map(),
    delegatedWorktreeEdges: [edge]
  })
  return Object.fromEntries([...children].map(([parent, rows]) => [parent, rows.map((r) => r.id)]))
}

describe('a delegated worker in the sidebar', () => {
  it("nests under its coordinator's own row, never under a same-named row of another host", () => {
    const sameIdElsewhere = { ...coordinator, hostId: 'runtime:env-2' as const }

    expect(nested([sameIdElsewhere, coordinator, remoteWorker])).toEqual({
      [COORDINATOR]: [remoteWorker.id]
    })
    expect(nested([sameIdElsewhere, remoteWorker])).toEqual({})
  })

  it('stays where lineage already put it', () => {
    expect(nested([coordinator, remoteWorker], new Map([[WORKER, COORDINATOR]]))).toEqual({})
  })

  // Why: the row emitter walks parents to the root, so a parent loop hangs the sidebar.
  it('is not nested under a coordinator that lineage already places beneath it', () => {
    expect(nested([coordinator, remoteWorker], new Map([[COORDINATOR, WORKER]]))).toEqual({})
  })
})
