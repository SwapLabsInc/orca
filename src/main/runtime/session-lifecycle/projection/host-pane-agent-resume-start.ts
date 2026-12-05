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
import type {
  RuntimeMobileSessionCreateTerminalResult,
  RuntimeMobileSessionTabActivationResult
} from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RuntimeMobileSessionTerminalTab } from '../../../../shared/remote-runtime/session-graph/runtime-mobile-session-tab-contracts'
import type { RuntimeConstructionBindings } from '../../construction/runtime-construction-dependencies'
import type { TerminalLossAgentResume } from '../../../agent-hooks/server/server-retained-identity'
import type { OrcaRuntimeWithAgentSessionResumeOwnership as AgentSessionResume } from './agent-session-resume-ownership'
import type { MobileSessionTabActivationOptions } from './mobile-session-tab-activation-options'

type PaneOwnedResumeStartup = Awaited<
  ReturnType<AgentSessionResume['resolvePaneOwnedResumeStartup']>
>

/** A hook-store resume whose spawn failed; `cause` is the spawn's error. */
export class RefusedHostPaneResume extends Error {
  constructor(cause: unknown) {
    super('host pane resume refused', { cause })
  }
}

/** An activation that waited for another's re-creation of its pane and then ran again. */
export class HostPaneActivationRejoined extends Error {
  constructor(readonly activation: RuntimeMobileSessionTabActivationResult) {
    super('host pane activation rejoined')
  }
}

function hostPaneId(worktreeId: string, tab: RuntimeMobileSessionTerminalTab): string {
  return `${worktreeId}\0${tab.parentTabId}\0${tab.leafId}`
}

export abstract class OrcaRuntimeWithHostPaneAgentResumeStart extends OrcaRuntimeWithDelegatedWorktreeEdgeSync {
  private readonly hostPaneRecreations = new Map<string, Promise<unknown>>()
  private readonly hostHookResumeStartups = new WeakSet<object>()
  protected readonly selectTerminalLossAgentResumeFn:
    | RuntimeConstructionBindings['selectTerminalLossAgentResume']
    | null

  constructor(...args: ConstructorParameters<typeof OrcaRuntimeWithDelegatedWorktreeEdgeSync>) {
    super(...args)
    this.selectTerminalLossAgentResumeFn = args[2]?.selectTerminalLossAgentResume ?? null
  }

  /** Settles with another activation's re-creation of the pane; undefined when none runs. */
  protected hostPaneRecreationInFlight(
    worktreeId: string,
    tab: RuntimeMobileSessionTerminalTab
  ): Promise<void> | undefined {
    return this.hostPaneRecreations.get(hostPaneId(worktreeId, tab))?.then(
      () => undefined,
      () => undefined
    )
  }

  protected trackHostPaneRecreation<T>(
    worktreeId: string,
    tab: RuntimeMobileSessionTerminalTab,
    recreation: Promise<T>
  ): Promise<T> {
    const paneId = hostPaneId(worktreeId, tab)
    this.hostPaneRecreations.set(paneId, recreation)
    const forget = (): void => {
      if (this.hostPaneRecreations.get(paneId) === recreation) {
        this.hostPaneRecreations.delete(paneId)
      }
    }
    recreation.then(forget, forget)
    return recreation
  }

  protected abstract materializePendingMobileSessionTerminal(
    worktreeId: string,
    tab: RuntimeMobileSessionTerminalTab,
    trigger: RestoredPaneTrigger & { sessionId?: string }
  ): Promise<RuntimeMobileSessionCreateTerminalResult>

  abstract activateMobileSessionTab(
    worktreeSelector: string,
    tabId: string,
    leafId: string | undefined,
    opts: MobileSessionTabActivationOptions
  ): Promise<RuntimeMobileSessionTabActivationResult>

  protected abstract resolvePaneOwnedResumeStartup(
    ...args: Parameters<AgentSessionResume['resolvePaneOwnedResumeStartup']>
  ): ReturnType<AgentSessionResume['resolvePaneOwnedResumeStartup']>

  /** Re-creates a host pane once across concurrent activations. A joiner waits for that one, then
   *  re-runs its activation against the re-created pane and throws the result as
   *  HostPaneActivationRejoined, from inside the caller's own error handling. */
  protected async materializeHostPaneOnce(
    worktreeId: string,
    tab: RuntimeMobileSessionTerminalTab,
    trigger: RestoredPaneTrigger,
    [worktreeSelector, tabId, leafId, opts]: readonly [
      string,
      string,
      string | undefined,
      MobileSessionTabActivationOptions
    ]
  ): Promise<RuntimeMobileSessionCreateTerminalResult> {
    const inFlight = this.hostPaneRecreationInFlight(worktreeId, tab)
    if (inFlight) {
      await inFlight
      // The second run is for the same person as the first (rule 4, teammate-rules.ts).
      throw new HostPaneActivationRejoined(
        await this.activateMobileSessionTab(worktreeSelector, tabId, leafId, {
          ...opts,
          person: opts.person
        })
      )
    }
    const sessionId = tab.ptyId ?? tab.parentLayout?.ptyIdsByLeafId?.[tab.leafId] ?? undefined
    return this.trackHostPaneRecreation(
      worktreeId,
      tab,
      this.materializePendingMobileSessionTerminal(worktreeId, tab, { ...trigger, sessionId })
    )
  }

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

  /** Whether the host's terminal-loss rules name a session this pane may resume. */
  protected selectsTerminalLossResume(tab: RuntimeMobileSessionTerminalTab): boolean {
    return this.selectTerminalLossResume(tab) !== null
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
    return (
      startup !== undefined &&
      'resumeProviderSession' in startup &&
      !findPaneSleepingRecord(this.getWorkspaceSessionForWorktree(worktreeId), worktreeId, tab)
    )
  }

  /** resolvePaneOwnedResumeStartup, noting as it resolves whether it resumes the hook store's
   *  session: a sleeping record saved later must not change what this start already is. */
  protected async resolveRestoredPaneStartup(
    worktreeId: string,
    tab: RuntimeMobileSessionTerminalTab
  ): Promise<PaneOwnedResumeStartup> {
    const startup = await this.resolvePaneOwnedResumeStartup(worktreeId, tab)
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
    trigger: RestoredPaneTrigger & { sessionId?: string }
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
        ...(trigger.automatic ? { refuseSleptWorktree: true } : {})
      }
    )
  }
}
