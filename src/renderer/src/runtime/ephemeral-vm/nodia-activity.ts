import { isAgentStatusFresh } from '#shared/agent-status/contracts/agent-status-freshness'
import type { AgentStatusEntry } from '#shared/agent-status/contracts/agent-status-types'
import { resolveAgentStatusWorktreeId } from '#shared/agent-status/identity/agent-status-worktree-attribution'
import { isAgentTimeAccruing } from '#shared/agent-status/lifecycle/agent-lead-status-fold'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '#shared/execution-host/execution-host'
import { getTabIdToWorktreeId } from '@/lib/workspace/tabs/tab-worktree-index'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'

const WATCH_OR_SERVER =
  /(?:^|\s)(?:dev|serve|start|watch|--watch|nodemon|http\.server|vite(?!\s+build)|tail\s+-f|node\s+server\.\w+)(?:$|\s|:)/i

function runningOnHost(
  state: AppState,
  workspaceId: string,
  host?: ExecutionHostId | null
): boolean {
  const vm = state.ephemeralVmRuntimesByWorkspaceId[workspaceId]
  if (!vm || (vm.status !== 'running' && vm.status !== 'suspend_failed')) {
    return false
  }
  return (
    !host || !vm.runtimeEnvironmentId || host === toRuntimeExecutionHostId(vm.runtimeEnvironmentId)
  )
}

function hasWork(entry: AgentStatusEntry, now: number): boolean {
  if (entry.paneSleep || !isAgentStatusFresh(entry, now)) {
    return false
  }
  if (isAgentTimeAccruing(entry)) {
    return true
  }
  // A monitor can outlive its turn indefinitely. Only count confirmed work behind it.
  return (
    entry.children?.some((child) => {
      if (child.membership !== 'live' || child.state !== 'working') {
        return false
      }
      if (child.kind !== 'command') {
        return child.kind === 'agent' || child.kind === 'workflow'
      }
      const command = child.operation?.input ?? child.description ?? child.name
      return Boolean(command && !WATCH_OR_SERVER.test(command))
    }) ?? false
  )
}

export function reportNodiaWork(report: (workspaceId: string) => void): void {
  const state = useAppStore.getState()
  if (!Object.keys(state.ephemeralVmRuntimesByWorkspaceId).length) {
    return
  }
  const now = Date.now()
  const tabs = getTabIdToWorktreeId(state.tabsByWorktree)
  const busy = new Set<string>()
  for (const entry of state.agentStatusByPaneKey.values()) {
    if (!hasWork(entry, now)) {
      continue
    }
    const id = resolveAgentStatusWorktreeId(entry, tabs)
    if (id && runningOnHost(state, id, entry.mirroredFromHostId)) {
      busy.add(id)
    }
  }
  for (const workspaceId of busy) {
    report(workspaceId)
  }
}

export function trackNodiaActivity(report: (workspaceId: string) => void): () => void {
  const input = (event: Event): void => {
    if (!event.isTrusted || !(event.target instanceof Element)) {
      return
    }
    const state = useAppStore.getState()
    const id = state.activeWorktreeId
    if (
      !id ||
      state.activeView !== 'terminal' ||
      state.activeModal !== 'none' ||
      !runningOnHost(state, id, state.activeWorkspaceExecutionHostId)
    ) {
      return
    }
    const surface = event.target.closest('[data-rendered-active-worktree-id]')
    if (
      surface?.getAttribute('data-rendered-active-worktree-id') === id ||
      (!surface && event.target.closest('[data-native-chat-root]'))
    ) {
      report(id)
    }
  }
  const listeners = new AbortController()
  for (const type of ['keydown', 'pointerdown', 'wheel', 'input', 'drop']) {
    window.addEventListener(type, input, { capture: true, passive: true, signal: listeners.signal })
  }
  return () => listeners.abort()
}
