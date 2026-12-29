import type { PaneAgentsPart } from '../../../../../agent-session/status/pane-agents-part'
import type { RuntimeOrchestrationPart } from '../../../../../orchestration/runtime-orchestration-part'
import type { TerminalInputPart } from '../../../../../terminal/input/terminal-input-part'
import type { OrchestrationDb } from '../../../../../orchestration/db/orchestration-db'
import type { RemoteDispatchAttachmentRow } from '../../../../../orchestration/db/orchestration-records'
import { isStructuredWorkerHandle } from '#shared/orchestration/workers/structured-worker-handle'

export const WORKER_RELEASE_CLOSING_TURN_TIMEOUT_MS = 15_000

type ClosingTurnRuntime = {
  parts: {
    agents: Pick<PaneAgentsPart, 'isTerminalRunningAgent'>
    input: Pick<TerminalInputPart, 'waitForTerminal'>
  }
}

/** Only an interactive release waits out the worker's closing turn, so only it needs a runtime that can. */
export type ClosingTurnMode =
  | { mode: 'recovery' }
  | { mode?: 'interactive'; runtime: ClosingTurnRuntime }

// Why: worker_done is a tool call inside the agent's last turn, so a coordinator that releases on
// receipt SIGTERMs the closing message mid-write.
async function awaitWorkerClosingTurn(
  runtime: ClosingTurnRuntime,
  terminalHandle: string
): Promise<void> {
  try {
    // Why: a bare shell never reports agent idle, so waiting on it would only add the full bound.
    if (!(await runtime.parts.agents.isTerminalRunningAgent(terminalHandle))) {
      return
    }
    await runtime.parts.input.waitForTerminal(terminalHandle, {
      condition: 'tui-idle',
      timeoutMs: WORKER_RELEASE_CLOSING_TURN_TIMEOUT_MS
    })
  } catch {
    // A timeout or a vanished handle ends the wait; the release's identity checks judge what is left.
  }
}

export async function awaitClosingTurnForMode(
  args: ClosingTurnMode & { db: OrchestrationDb; dispatchId: string },
  terminalHandle: string | null
): Promise<void> {
  // Recovery must not stall startup; a stored archive or a structured worker leaves no turn to wait on.
  if (
    args.mode === 'recovery' ||
    !terminalHandle ||
    isStructuredWorkerHandle(terminalHandle) ||
    hasStoredArchive(args.db, args.dispatchId)
  ) {
    return
  }
  await awaitWorkerClosingTurn(args.runtime, terminalHandle)
}

/** A federated release waits where the worker runs, before that host observes the attachment. */
export function awaitFederatedClosingTurn(
  runtime: ClosingTurnRuntime & {
    parts: { orchestration: Pick<RuntimeOrchestrationPart, 'getOrchestrationDb'> }
  },
  dispatchId: string,
  attachment: Pick<RemoteDispatchAttachmentRow, 'stage' | 'terminal_handle'>
): Promise<void> {
  return awaitClosingTurnForMode(
    { runtime, db: runtime.parts.orchestration.getOrchestrationDb(), dispatchId },
    attachment.stage === 'released' ? null : attachment.terminal_handle
  )
}

// An unreadable store still gets the wait; reporting the read failure stays with the release.
function hasStoredArchive(db: OrchestrationDb, dispatchId: string): boolean {
  try {
    return Boolean(db.terminalArchives.getWorkerTerminalArchive(dispatchId))
  } catch {
    return false
  }
}
