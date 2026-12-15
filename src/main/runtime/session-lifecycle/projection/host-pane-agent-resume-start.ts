// SwapLabs fork (#30): a re-created pane resumes the agent its execution host's hook store kept for
// it through upstream's hook-row resume (#34054), under the host's terminal-loss rules, with the
// settings-default flags (#40), no declared restore intent, and a plain shell if its spawn fails.
// Why signals: upstream's pane-start methods sit at their max-lines budget, so each takes one fork
// line that throws, and host-pane-resume-recovery.ts turns the throw into the fork's outcome.

import { OrcaRuntimeWithDelegatedWorktreeEdgeSync } from './delegated-worktree-edge-graph-sync'
import { findPaneSleepingRecord } from './pane-sleeping-record'
import { isWorktreeTerminalsSleepingError } from '../../../../shared/workspace/lifecycle/workspace-sleep'
import type { RestoredPaneTrigger } from '../../terminal/recovery/restored-pane-start'
import type {
  MobileTerminalCommand,
  MobileTerminalResumeCommand
} from '../../terminal/launch/mobile-terminal-startup'
import type { SleepingAgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-resume'
import { agentProviderSessionsEqual } from '../../../../shared/agent-session/lifecycle/resume/agent-provider-session-equality'
import { makePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import {
  resolveTuiAgentLaunchArgs,
  resolveTuiAgentLaunchEnv
} from '../../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import type { RuntimeMobileSessionCreateTerminalResult } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RuntimeMobileSessionTerminalTab } from '../../../../shared/remote-runtime/session-graph/runtime-mobile-session-tab-contracts'
import type { RuntimeConstructionBindings } from '../../construction/runtime-construction-dependencies'
import type { TerminalLossAgentResume } from '../../../agent-hooks/server/server-retained-identity'
import type { OrcaRuntimeWithAgentSessionResumeOwnership as AgentSessionResume } from './agent-session-resume-ownership'

type PaneOwnedResumeStartup = Awaited<
  ReturnType<AgentSessionResume['resolvePaneOwnedResumeStartup']>
>

/** A hook-store resume whose spawn failed; `cause` is the spawn's error. */
export class RefusedHostPaneResume extends Error {
  constructor(cause: unknown) {
    super('host pane resume refused', { cause })
  }
}

export abstract class OrcaRuntimeWithHostPaneAgentResumeStart extends OrcaRuntimeWithDelegatedWorktreeEdgeSync {
  private readonly hostHookResumeStartups = new WeakSet<object>()
  protected readonly selectTerminalLossAgentResumeFn:
    | RuntimeConstructionBindings['selectTerminalLossAgentResume']
    | null

  constructor(...args: ConstructorParameters<typeof OrcaRuntimeWithDelegatedWorktreeEdgeSync>) {
    super(...args)
    this.selectTerminalLossAgentResumeFn = args[2]?.selectTerminalLossAgentResume ?? null
  }

  protected abstract resolvePaneOwnedResumeStartup(
    ...args: Parameters<AgentSessionResume['resolvePaneOwnedResumeStartup']>
  ): ReturnType<AgentSessionResume['resolvePaneOwnedResumeStartup']>

  /** The session the host's terminal-loss rules let this pane resume; null when none or unwired. */
  private selectTerminalLossResume(
    tab: RuntimeMobileSessionTerminalTab
  ): TerminalLossAgentResume | null {
    const isPaneTerminalLive = (paneKey: string): boolean =>
      [...this.ptysById.values()].some((pty) => pty.connected && pty.paneKey === paneKey)
    return (
      this.selectTerminalLossAgentResumeFn?.(
        makePaneKey(tab.parentTabId, tab.leafId),
        isPaneTerminalLive
      ) ?? null
    )
  }

  /**
   * The hook-row record a re-created pane may resume, relaunched with the host's settings-default
   * flags; null when the host store keeps that session for a manual resume only, such as one the
   * user ended (docs/reference/swaplabs-agent-resume.md).
   */
  protected admitHostPaneAgentResume(
    tab: RuntimeMobileSessionTerminalTab,
    record: SleepingAgentSessionRecord
  ): SleepingAgentSessionRecord | null {
    if (this.selectTerminalLossAgentResumeFn) {
      const resume = this.selectTerminalLossResume(tab)
      if (
        resume?.agent !== record.agent ||
        !agentProviderSessionsEqual(record.agent, resume.providerSession, record.providerSession)
      ) {
        return null
      }
    }
    const settings = this.store?.getSettings()
    return settings
      ? {
          ...record,
          launchConfig: {
            agentArgs: resolveTuiAgentLaunchArgs(record.agent, settings),
            agentEnv: resolveTuiAgentLaunchEnv(record.agent, settings)
          }
        }
      : record
  }

  /** Whether the pane's startup resumes the session its hook rows name, not a saved record. */
  private resumesFromHostHookStore(
    worktreeId: string,
    tab: RuntimeMobileSessionTerminalTab,
    startup: MobileTerminalCommand | MobileTerminalResumeCommand | undefined
  ): boolean {
    const rows = this.getAgentProviderSessionRowsForPaneFn?.(
      makePaneKey(tab.parentTabId, tab.leafId)
    )
    return (
      startup !== undefined &&
      'resumeProviderSession' in startup &&
      // With no such row, the session is the opening client's hint.
      rows?.some((row) => row.providerSession) === true &&
      !findPaneSleepingRecord(this.getWorkspaceSessionForWorktree(worktreeId), worktreeId, tab)
    )
  }

  /** resolvePaneOwnedResumeStartup, noting as it resolves whether it resumes the hook store's
   *  session: a sleeping record saved later must not change what this start already is. */
  protected async resolveRestoredPaneStartup(
    ...args: Parameters<AgentSessionResume['resolvePaneOwnedResumeStartup']>
  ): Promise<PaneOwnedResumeStartup> {
    const [worktreeId, tab] = args
    const startup = await this.resolvePaneOwnedResumeStartup(...args)
    if (startup && this.resumesFromHostHookStore(worktreeId, tab, startup)) {
      this.hostHookResumeStartups.add(startup)
    }
    return startup
  }

  /** Why undeclared: the host paces a hook-store resume but never defers or pauses it (#41). */
  protected restoreSpawnIntent(
    startup: PaneOwnedResumeStartup,
    automatic: boolean
  ): 'automatic-restore' | 'user-resume' | undefined {
    if (startup && this.hostHookResumeStartups.has(startup)) {
      return undefined
    }
    return automatic ? 'automatic-restore' : 'user-resume'
  }

  /** Throws RefusedHostPaneResume for a failed hook-store resume, which then opens the pane's
   *  shell; a slept worktree refuses it, and that error is left to the caller. */
  protected throwRefusedHostResume(startup: PaneOwnedResumeStartup, err: unknown): void {
    if (
      startup &&
      this.hostHookResumeStartups.has(startup) &&
      !isWorktreeTerminalsSleepingError(err)
    ) {
      throw new RefusedHostPaneResume(err)
    }
  }

  /**
   * The pane's plain shell after a refused hook-store resume (an auth switch, an env conflict); the
   * hook store keeps the session for the pane's next re-creation.
   */
  protected openShellAfterRefusedHostResume(
    worktreeId: string,
    tab: RuntimeMobileSessionTerminalTab,
    err: unknown,
    trigger: RestoredPaneTrigger & { sessionId?: string; presentation?: 'background' }
  ): Promise<RuntimeMobileSessionCreateTerminalResult> {
    const paneKey = makePaneKey(tab.parentTabId, tab.leafId)
    console.warn(`[host-pane-resume] resume spawn failed for ${paneKey}; opening a shell:`, err)
    return this.createRuntimeOwnedMobileSessionTerminal(
      worktreeId,
      trigger.targetsHost ?? false,
      undefined,
      {
        identity: { tabId: tab.parentTabId, leafId: tab.leafId, sessionId: trigger.sessionId },
        cwd: tab.startupCwd,
        launchAgent: tab.launchAgent,
        targetGroupId: trigger.targetGroupId,
        ...(trigger.presentation ? { presentation: trigger.presentation } : {}),
        ...(trigger.wslUserAct ? { wslUserAct: trigger.wslUserAct } : {}),
        ...(trigger.automatic ? { refuseSleptWorktree: true } : {}),
        ...(!trigger.targetsHost ? { surfaceOwner: false as const } : {}),
        reopensPane: true
      }
    )
  }
}
