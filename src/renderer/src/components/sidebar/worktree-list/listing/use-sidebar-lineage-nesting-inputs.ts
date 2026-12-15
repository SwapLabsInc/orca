import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectSidebarLineageParentIdentities } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'

/** The row plan's nesting inputs as one memo dependency: lineage parents plus delegated workers. */
export function useSidebarLineageNestingInputs() {
  const lineageParentIdentities = useAppStoreWithHostStatuses(selectSidebarLineageParentIdentities)
  const delegatedWorktreeEdges = useAppStoreKey('delegatedWorktreeEdges')
  return useMemo(
    () => ({ lineageParentIdentities, delegatedWorktreeEdges }),
    [lineageParentIdentities, delegatedWorktreeEdges]
  )
}
