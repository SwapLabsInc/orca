import { AgentResumeChooserPortals } from './AgentResumeChooserPortals'
import { SessionRestoredBannerPortals } from './SessionRestoredBannerPortals'
import type { TerminalPaneController } from '../controller/use-terminal-pane-controller'
import { showsPaneHeaders } from '../titles/split-pane-header-mode'

/** SwapLabs: the fork's resume chooser beside upstream's restored-session banner. */
export function TerminalPaneRestorePortals({
  controller
}: {
  controller: TerminalPaneController
}): React.JSX.Element {
  const { isActive, managedPanes, sessionRestoredBannerPaneIds, showSplitButton, tabId } =
    controller
  return (
    <>
      {/* Pane headers carry the restore notice themselves. */}
      {showsPaneHeaders({ showSplitButton }) ? null : (
        <SessionRestoredBannerPortals panes={managedPanes} paneIds={sessionRestoredBannerPaneIds} />
      )}
      {/* Only the active tab: the chooser is an app-modal Dialog now, and an inactive tab's
          pending choice would otherwise follow the user onto whatever tab they switched to. */}
      {isActive && <AgentResumeChooserPortals tabId={tabId} panes={managedPanes} />}
    </>
  )
}
