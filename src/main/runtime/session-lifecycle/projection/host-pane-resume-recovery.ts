// SwapLabs fork (#30): what the signals thrown inside upstream's pane-start methods turn into
// (host-pane-agent-resume-start.ts), kept here so those methods stay within max-lines.

import { OrcaRuntimeWithPerformMobileSessionPtyRecordsRefresh } from './perform-mobile-session-pty-records-refresh'
import { HostPaneActivationRejoined, RefusedHostPaneResume } from './host-pane-agent-resume-start'

type PtyRecordsRefresh = OrcaRuntimeWithPerformMobileSessionPtyRecordsRefresh

export abstract class OrcaRuntimeWithHostPaneResumeRecovery extends OrcaRuntimeWithPerformMobileSessionPtyRecordsRefresh {
  /** A refused hook-store resume opens the pane's plain shell; upstream's own failure handling for
   *  the start has run up to the throw, and none of it after. */
  protected override async materializePendingMobileSessionTerminal(
    ...args: Parameters<PtyRecordsRefresh['materializePendingMobileSessionTerminal']>
  ): ReturnType<PtyRecordsRefresh['materializePendingMobileSessionTerminal']> {
    try {
      return await super.materializePendingMobileSessionTerminal(...args)
    } catch (err) {
      if (err instanceof RefusedHostPaneResume) {
        const [worktreeId, tab, trigger] = args
        return await this.openShellAfterRefusedHostResume(worktreeId, tab, err.cause, trigger)
      }
      throw err
    }
  }

  /** An activation that joined another's re-creation of its pane returns its own second run. */
  override async activateMobileSessionTab(
    ...args: Parameters<PtyRecordsRefresh['activateMobileSessionTab']>
  ): ReturnType<PtyRecordsRefresh['activateMobileSessionTab']> {
    try {
      return await super.activateMobileSessionTab(...args)
    } catch (err) {
      if (err instanceof HostPaneActivationRejoined) {
        return err.activation
      }
      throw err
    }
  }
}
