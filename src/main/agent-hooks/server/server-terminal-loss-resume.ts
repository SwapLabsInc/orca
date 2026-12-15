import { AgentHookServerMarkedExitProof } from './server-marked-exit-proof'
import {
  isResumableIdentityRow,
  readStatusRowsForUpdate,
  selectTerminalLossAgentResume,
  type TerminalLossAgentResume
} from './server-retained-identity'
import type {
  EnrichedAgentHookEventPayload,
  IncomingAgentHookEvent,
  NormalizedLocalHook,
  UserEndedAgentSession
} from './server-types'
import type { AgentHookEventPayload } from '../../../shared/agent-hook-listener/listener-event'
import {
  statusRowToComplete,
  type AgentHookSource
} from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import { launchTokenHash } from '../../../shared/agent-hook-listener/transport/agent-hook-spool'
import {
  isSameAgentProcess,
  readAgentProcessIdentity
} from '../../../shared/agent-status/process/agent-process-presence'
import { parseHookEnvelope } from '../../../shared/agent-hook-listener/hook-envelope'
import { readClaudeUserEndedSessionId } from '../../../shared/agent-hook-listener/providers/claude/lifecycle/claude-session-end'

export abstract class AgentHookServerTerminalLossResume extends AgentHookServerMarkedExitProof {
  /** The agent session the execution host may resume when it re-creates `paneKey`'s terminal. */
  selectTerminalLossResume(
    paneKey: string,
    isPaneTerminalLive: (paneKey: string) => boolean
  ): TerminalLossAgentResume | null {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Main admits enriched legacy rows; the shared view declares their base event type.
    const rows = this.state.lastStatusByPaneKey.values() as Iterable<EnrichedAgentHookEventPayload>
    return selectTerminalLossAgentResume(
      rows,
      this.resolvePaneKeyAlias(paneKey),
      isPaneTerminalLive
    )
  }

  /** The stored row a relay hook in `paneKey` completes; a retired pane's remnant counts as none. */
  protected readStatusRowToComplete(paneKey: string): AgentHookEventPayload | undefined {
    return statusRowToComplete(this.state.lastStatusByPaneKey.get(paneKey))
  }

  /** A relay's notice that the user ended its Claude session; the local server reads the raw hook. */
  protected retireRelayUserEndedSession(
    notice: {
      source?: unknown
      userEndedSessionId?: unknown
      launchToken?: string
      isReplay?: boolean
    },
    paneKey: string,
    connectionId: string | null
  ): void {
    const sessionId = notice.userEndedSessionId
    if (
      notice.source !== 'claude' ||
      typeof sessionId !== 'string' ||
      !sessionId ||
      !connectionId
    ) {
      return
    }
    const { launchToken, isReplay } = notice
    this.retireUserEndedSession(
      { paneKey, sessionId, launchToken, connectionId },
      isReplay === true
    )
  }

  /** Marks the row of a relay that reports user-ended sessions: only its rows prove the user did not
   *  quit the agent, so only they may be resumed after the pane's terminal is lost. */
  protected withRelayUserEndedSessionReports(
    envelope: { reportsUserEndedSessions?: unknown },
    event: IncomingAgentHookEvent
  ): IncomingAgentHookEvent & { reportsUserEndedSessions?: true } {
    return envelope.reportsUserEndedSessions === true
      ? { ...event, reportsUserEndedSessions: true }
      : event
  }

  /** The session a local Claude hook says its user ended, read from the raw hook body. */
  protected readClaudeUserEndedSession(body: unknown): NormalizedLocalHook['userEndedSession'] {
    const envelope = parseHookEnvelope(this.state, 'claude', body, this.env)
    const sessionId = envelope ? readClaudeUserEndedSessionId(envelope) : null
    if (!envelope || !sessionId) {
      return undefined
    }
    const sender = readAgentProcessIdentity(envelope.record.agentProcess)
    return {
      paneKey: envelope.paneKey,
      sessionId,
      ...(envelope.launchToken ? { launchToken: envelope.launchToken } : {}),
      ...(sender ? { sender } : {})
    }
  }

  /** A hook that leaves no status of its own, with the session its user ended when it says so. */
  protected withClaudeUserEndedSession(
    event: NormalizedLocalHook['event'],
    body: unknown
  ): NormalizedLocalHook {
    // Why: a live hook for another pane says nothing about this session.
    if (event && !event.agentPresence?.ended) {
      return { event }
    }
    const userEndedSession = this.readClaudeUserEndedSession(body)
    return userEndedSession ? { event, userEndedSession } : { event }
  }

  /** Normalizes a live (not replayed) hook, first retiring the session its user ended. */
  protected normalizeLiveLocalHookPayload(
    source: AgentHookSource,
    body: unknown
  ): NormalizedLocalHook {
    const normalized = this.normalizeLocalHookPayload(source, body)
    this.retireUserEndedSession(normalized.userEndedSession, false)
    return normalized
  }

  // Why redeclared: the state contract's signature carries no replay flag.
  protected abstract override normalizeLocalHookPayload(
    source: AgentHookSource,
    body: unknown,
    isReplay?: boolean
  ): NormalizedLocalHook

  /** Normalizes a replayed (spooled) hook, first retiring the session its user ended. */
  protected normalizeReplayedLocalHookPayload(
    source: AgentHookSource,
    body: unknown
  ): NormalizedLocalHook {
    const normalized = this.normalizeLocalHookPayload(source, body, true)
    this.retireUserEndedSession(normalized.userEndedSession, true)
    return normalized
  }

  /** The agent reported that the user ended its session: the pane keeps the identity for a manual
   *  resume, but a later loss of its terminal must not bring the agent back. */
  protected retireUserEndedSession(
    ended: UserEndedAgentSession | undefined,
    isReplay: boolean
  ): void {
    if (!ended) {
      return
    }
    const paneKey = this.resolvePaneKeyAlias(ended.paneKey)
    const { stored: row } = readStatusRowsForUpdate(this.state, paneKey)
    // Why: a repeated hook finds the session already retired as ended, with nothing left to record.
    if (row?.agentPresence?.ended && !isResumableIdentityRow(row)) {
      return
    }
    // Why: a nested CLI inherits the pane key, so only the session the row names may retire it,
    // only the route that produced the row may speak for it, and never another identified process.
    const owner = row?.agentPresence?.process
    if (
      row?.providerSession?.id !== ended.sessionId ||
      (row.connectionId ?? null) !== (ended.connectionId ?? null) ||
      (ended.sender && owner && !isSameAgentProcess(ended.sender, owner))
    ) {
      return
    }
    // Why: a resume keeps the session id under a new launch token, so a late SessionEnd from the
    // previous process must not retire the one that replaced it.
    const endedToken = ended.launchToken?.trim()
    const rowToken = row.launchToken?.trim()
    const rowTokenHash = rowToken
      ? launchTokenHash(rowToken)
      : this.hydratedLaunchTokenHashByPaneKey.get(paneKey)
    if (endedToken && rowTokenHash && launchTokenHash(endedToken) !== rowTokenHash) {
      return
    }
    const disposition = this.getAgentStatusDisposition(paneKey, {
      source: 'claude',
      hookEventName: 'SessionEnd',
      isReplay,
      launchToken: ended.launchToken
    })
    if (disposition === 'accept' && this.hasLiveClaimsForPaneKey(paneKey)) {
      // Why: the exit hook that follows finds no owner and is dropped, so record the ended
      // process here: nothing probes it again, and its late hooks cannot bring the row back.
      const presence = row.agentPresence
      // Why here: the exit hook that would carry upstream's quit proof is dropped (above), and
      // without the proof the exit keeps the saved record. A relay's replay proves nothing, as upstream.
      if (!isReplay || !ended.connectionId) {
        this.noteUserEndedAgent(paneKey, 0, { explicitQuit: true })
      }
      this.reconcileEndedProcessForPaneKeys([paneKey], {
        userEnded: true,
        ...(presence ? { endedPresence: { ...presence, ended: true as const } } : {})
      })
    }
  }
}
