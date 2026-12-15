// SwapLabs fork (#1): a pane's saved resume record is its sole resume handle, so a status that says
// nothing about its session keeps it. The window and main both record by these rules.

import { mainAgentStatusEqual } from '../../../agent-status/lifecycle/main-agent-status'
import type {
  AgentProviderSessionMetadata,
  SleepingAgentSessionRecord
} from '../agent-session-resume'
import { agentProviderSessionsEqual } from './agent-provider-session-equality'
import { liveResumeRecordChange, type ResumeRecordStatus } from './agent-resume-record-from-status'

/** Omission is not evidence. `interrupted` is refreshed from every payload, so a payload that says
 *  nothing about it must not clear a prior marker — the row then reads as passive hibernation and
 *  the resume path clears it instead of resuming. Cleared only on an explicit negative, and
 *  inherited only from a record that names the same session this entry does (EP-STATE). */
export function resolveInterruptedMarker(
  entry: Pick<ResumeRecordStatus, 'agentType' | 'interrupted' | 'providerSession'>,
  priorRecord: SleepingAgentSessionRecord | undefined
): boolean {
  if (entry.interrupted !== undefined) {
    return entry.interrupted
  }
  if (!priorRecord || !entry.providerSession || entry.agentType !== priorRecord.agent) {
    return false
  }
  return (
    priorRecord.interrupted === true &&
    agentProviderSessionsEqual(
      priorRecord.agent,
      priorRecord.providerSession,
      entry.providerSession
    )
  )
}

// Why positive evidence only: this is the pane's sole resume handle, and a row with no provider
// session (OSC, replay, unhydrated worktree) says nothing about it.
export function shouldRetireSleepingRecord(args: {
  entry: Pick<ResumeRecordStatus, 'agentType' | 'providerSession' | 'terminalResumeEligible'>
  existingRecord: SleepingAgentSessionRecord
  /** The build's resolved session, which may be inherited from the live row the payload omitted. */
  providerSession: AgentProviderSessionMetadata | undefined
}): boolean {
  if (args.entry.terminalResumeEligible === false) {
    return true
  }
  // A pane that switched agent has positively moved on; an undefined type is unknown, not changed.
  if (args.entry.agentType !== undefined && args.entry.agentType !== args.existingRecord.agent) {
    return true
  }
  const providerSession = args.providerSession ?? args.entry.providerSession
  if (!providerSession) {
    return false
  }
  // Reached only when this session built no record, so a different id is an unresumable successor.
  return !agentProviderSessionsEqual(
    args.existingRecord.agent,
    args.existingRecord.providerSession,
    providerSession
  )
}

/** Keeps the resume identity; refreshes the volatile fields readers show as live pane state. */
export function refreshRetainedSleepingRecord(
  record: SleepingAgentSessionRecord,
  entry: ResumeRecordStatus,
  /** The owner retired the launch: its note ends with it, the resume identity stays. */
  launchRetired = false
): SleepingAgentSessionRecord {
  // Why: a finished pane's handle carries resume identity, not the completed turn's text.
  const prompt = entry.state === 'done' ? '' : entry.prompt
  const lastAssistantMessage = entry.state === 'done' ? undefined : entry.lastAssistantMessage
  // No title means unknown, not cleared.
  const terminalTitle = entry.terminalTitle ?? record.terminalTitle
  // Already established as this record's own session by `shouldRetireSleepingRecord`, so the prior
  // marker carries over directly. See `resolveInterruptedMarker` for why omission cannot clear it.
  const interrupted = entry.interrupted ?? record.interrupted === true
  if (
    record.state === entry.state &&
    record.prompt === prompt &&
    record.updatedAt === entry.updatedAt &&
    record.terminalTitle === terminalTitle &&
    record.lastAssistantMessage === lastAssistantMessage &&
    (record.interrupted === true) === interrupted &&
    mainAgentStatusEqual(record.mainAgent, entry.mainAgent) &&
    !(launchRetired && record.launchConfig)
  ) {
    return record
  }
  const next: SleepingAgentSessionRecord = {
    ...record,
    state: entry.state,
    prompt,
    updatedAt: entry.updatedAt
  }
  if (terminalTitle === undefined) {
    delete next.terminalTitle
  } else {
    next.terminalTitle = terminalTitle
  }
  if (lastAssistantMessage === undefined) {
    delete next.lastAssistantMessage
  } else {
    next.lastAssistantMessage = lastAssistantMessage
  }
  if (interrupted) {
    next.interrupted = true
  } else {
    delete next.interrupted
  }
  if (launchRetired) {
    delete next.launchConfig
  }
  // Both verdict forms move together (`agentVerdictFields`): a stale `mainAgent` outranks the flag.
  if (entry.mainAgent) {
    next.mainAgent = entry.mainAgent
  } else {
    delete next.mainAgent
  }
  return next
}

/** `liveResumeRecordChange` for main, where a status that names no session keeps the handle. */
export function resumeRecordChangeKeepingHandle(
  existing: SleepingAgentSessionRecord | undefined,
  live: SleepingAgentSessionRecord | null,
  status: ResumeRecordStatus
): ReturnType<typeof liveResumeRecordChange> {
  // A sessionless done is upstream's to judge: it keeps the record as it is, or reads a boundary.
  const isSilent = !live && !status.providerSession && status.state !== 'done'
  if (
    !existing ||
    !isSilent ||
    shouldRetireSleepingRecord({
      entry: status,
      existingRecord: existing,
      providerSession: undefined
    })
  ) {
    return liveResumeRecordChange(existing, live, status)
  }
  const refreshed = refreshRetainedSleepingRecord(existing, status)
  return refreshed === existing ? null : { set: refreshed }
}
