import { useCallback } from 'react'
import { TerminalSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useShortcutKeyDetails } from '@/lib/keyboard/useShortcutLabel'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { shouldShowTabGroupEmptyState } from './tab-group-empty-state-visibility'

// Why: a workspace whose last tab a runtime closed (e.g. a released orchestration worker) stays
// active, and a runtime-owned one is deliberately not re-seeded, so the body needs its own way back.
// Why its own store reads: the panel no longer holds the group's model (the strip does, and it
// unmounts while hidden), and TabGroupPanel is at its line limit, so its mount is one line.
export function TabGroupEmptyState({
  worktreeId,
  groupId
}: {
  worktreeId: string
  groupId: string
}): React.JSX.Element | null {
  const shown = useAppStoreFields(
    ['tabsByWorktree', 'unifiedTabsByWorktree', 'workspaceSessionReady'],
    (state) => {
      // Why the row first: this runs for every mounted panel on each store update, hidden ones included.
      if (state.tabsByWorktree[worktreeId]?.length !== 0) {
        return false
      }
      const unifiedTabs = state.unifiedTabsByWorktree[worktreeId] ?? []
      return shouldShowTabGroupEmptyState({
        workspaceSessionReady: state.workspaceSessionReady,
        tabsByWorktree: state.tabsByWorktree,
        worktreeId,
        groupTabCount: unifiedTabs.filter((tab) => tab.groupId === groupId).length
      })
    }
  )
  const newTerminalTab = useCallback(() => {
    void useAppStore.getState().openNewTerminalTabInActiveWorkspace(groupId)
  }, [groupId])
  return shown ? <NewTerminalPrompt onNewTerminal={newTerminalTab} /> : null
}

function NewTerminalPrompt({ onNewTerminal }: { onNewTerminal: () => void }): React.JSX.Element {
  const t = useTranslate()
  const shortcut = useShortcutKeyDetails('tab.newTerminal')
  return (
    <div className="absolute inset-0 flex items-center justify-center" data-tab-group-empty-state>
      <Button type="button" variant="ghost" size="sm" onClick={onNewTerminal}>
        <TerminalSquare />
        {t('auto.components.tab.bar.TabBar.d364f3c8d4', 'New Terminal')}
        {shortcut.keys.length > 0 ? (
          <ShortcutKeyCombo keys={shortcut.keys} doubleTap={shortcut.doubleTap} />
        ) : null}
      </Button>
    </div>
  )
}
