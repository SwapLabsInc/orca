// SwapLabs fork (#1): main keeps a pane's resume record through a status that names no session.
import { expect, it } from 'vitest'
import { getDefaultWorkspaceSession } from '../../../../shared/orca-profiles/constants'
import type { AgentStatusIpcPayload } from '../../../../shared/agent-status/contracts/agent-status-ipc-payload'
import { hookStatusResumeCommand, resumeStatusFromHookRow } from './hook-status-resume-records'

const paneKey = 'tab-a:22222222-2222-4222-8222-222222222222'
const record = {
  paneKey,
  tabId: 'tab-a',
  worktreeId: 'wt-a',
  agent: 'claude' as const,
  providerSession: { key: 'session_id' as const, id: 'session-a' },
  prompt: '',
  state: 'done' as const,
  capturedAt: 1,
  updatedAt: 1,
  origin: 'live' as const
}
const session = {
  ...getDefaultWorkspaceSession(),
  tabsByWorktree: {
    'wt-a': [
      {
        id: 'tab-a',
        ptyId: null,
        worktreeId: 'wt-a',
        title: 'Claude',
        customTitle: null,
        color: null,
        sortOrder: 0,
        createdAt: 0
      }
    ]
  },
  sleepingAgentSessionsByPaneKey: { [paneKey]: record }
}

function commandFor(row: Partial<AgentStatusIpcPayload>) {
  const status = resumeStatusFromHookRow(
    {
      paneKey,
      agentType: 'claude',
      state: 'working',
      prompt: 'next turn',
      connectionId: null,
      receivedAt: 2,
      stateStartedAt: 2,
      ...row
    },
    undefined
  )
  return hookStatusResumeCommand({
    status: status!,
    session,
    worktreeId: 'wt-a',
    launchConfigOf: () => undefined
  })
}

it("keeps the pane's session through a working status that names none", () => {
  const command = commandFor({})

  expect(command?.type).toBe('sleep')
  expect(command?.type === 'sleep' ? command.records : []).toEqual([
    { ...record, state: 'working', prompt: 'next turn', updatedAt: 2 }
  ])
})

it("clears the pane's record when another agent takes the pane", () => {
  expect(commandFor({ agentType: 'codex' })?.type).toBe('wake')
})
