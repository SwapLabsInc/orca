import { expect, it } from 'vitest'
import { makePaneKey } from '../workspace-layout/stable-pane-id'
import { createHookListenerState } from './listener-state'
import { normalizeHookPayload } from './normalization/normalize-hook-payload'

function claudeSessionEnd(reason: string): ReturnType<typeof normalizeHookPayload> {
  return normalizeHookPayload(
    createHookListenerState(),
    'claude',
    {
      paneKey: makePaneKey('tab-1', '11111111-1111-4111-8111-111111111111'),
      tabId: 'tab-1',
      env: 'production',
      agentProcess: JSON.stringify({ pid: 4242, platform: 'linux', startTime: '100' }),
      payload: { hook_event_name: 'SessionEnd', session_id: 'session-a', reason }
    },
    'production'
  )
}

// SwapLabs: pins the fork's reason in hook-envelope.ts, which a sync must not drop.
it("reads a Claude bypass_permissions_disabled exit as the user's quit, which retires the pane's resume, and a signal's exit as not", () => {
  expect(claudeSessionEnd('bypass_permissions_disabled')).toMatchObject({
    agentPresence: { ended: true },
    endedByUser: true
  })

  const signalled = claudeSessionEnd('other')
  expect(signalled).toMatchObject({ agentPresence: { ended: true } })
  expect(signalled?.endedByUser).toBeUndefined()
})
