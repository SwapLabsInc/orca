import { afterEach, describe, expect, it, vi } from 'vitest'
import { ORCHESTRATION_CONTRACT_VERSION } from '#shared/orchestration/orchestration-runtime-capabilities'
import { OrcaRuntimeService } from '../../../../../orca-runtime'
import { OrchestrationDb } from '../../../../../orchestration/db/orchestration-db'
import { eraseRpcMethods, isStreamingMethod } from '../../../../core'
import { ORCHESTRATION_METHODS } from '../../orchestration'
import { createWorkerReleaseFixture, deferred } from './worker-release.test-fixture'

type WaitResult = Awaited<ReturnType<OrcaRuntimeService['parts']['input']['waitForTerminal']>>
type Release = { runtime: OrcaRuntimeService; handle: string; release: () => Promise<unknown> }

const HOME_FINGERPRINT = 'home-peer'
const REMOTE_PANE_KEY = 'tab_remote:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const REMOTE_INCARNATION = 'runtime:pty:7'

const closers: (() => void)[] = []

afterEach(() => {
  for (const close of closers.splice(0)) {
    close()
  }
  vi.restoreAllMocks()
})

async function localRelease(): Promise<Release> {
  const fixture = createWorkerReleaseFixture()
  closers.push(() => fixture.db.close())
  const { dispatchId } = await fixture.startSettledWorker()
  return {
    runtime: fixture.runtime,
    handle: 'term_worker',
    release: () => fixture.call('orchestration.workerRelease', { dispatch: dispatchId })
  }
}

/** The execution host's side of a release its coordinator asked for over a paired server. */
async function connectedServerRelease(): Promise<Release> {
  const handle = 'term_remote'
  const dispatchId = 'ctx_remote'
  const db = new OrchestrationDb(':memory:')
  closers.push(() => db.close())
  const runtime = new OrcaRuntimeService()
  runtime.parts.crew.setOrchestrationDb(db)
  vi.spyOn(runtime.parts.records, 'getTerminalPaneKey').mockReturnValue(REMOTE_PANE_KEY)
  vi.spyOn(runtime.parts.records, 'getTerminalProcessIncarnation').mockReturnValue(
    REMOTE_INCARNATION
  )
  vi.spyOn(runtime.parts.queries, 'showTerminal').mockImplementation(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: release reads only the handle, worktree and status of a shown terminal.
    async () => ({ handle, worktreeId: 'repo::remote', status: 'running' }) as never
  )
  vi.spyOn(runtime.parts.registry, 'getTerminalLivenessVerdict').mockReturnValue({
    status: 'live',
    ptyIds: [handle]
  })
  vi.spyOn(runtime.parts.workers, 'getExactWorkerProviderSession').mockReturnValue(null)
  vi.spyOn(runtime.parts.agents, 'isTerminalRunningAgent').mockResolvedValue(true)
  vi.spyOn(runtime.parts.tabClose, 'closeTerminal').mockResolvedValue({
    handle,
    tabId: 'tab-remote',
    ptyKilled: true
  })
  db.remoteAttachments.createRemoteDispatchAttachment({
    runId: 'run-home',
    dispatchId,
    taskId: `task_${dispatchId}`,
    homePeerFingerprint: HOME_FINGERPRINT,
    protocolVersion: ORCHESTRATION_CONTRACT_VERSION,
    runtimeEpoch: runtime.parts.host.getRuntimeId(),
    mutationReceipt: {
      callerFingerprint: HOME_FINGERPRINT,
      requestId: `request_${dispatchId}`,
      method: 'orchestration.federationAttachStart',
      payloadHash: `hash_${dispatchId}`
    }
  })
  db.remoteAuthority.prepareRemoteAttachmentAuthority({
    dispatchId,
    paneKey: REMOTE_PANE_KEY,
    processIncarnation: REMOTE_INCARNATION,
    worktreeId: 'repo::remote',
    terminalHandle: handle,
    setupState: 'not_applicable',
    effects: [{ kind: 'terminal', action: 'created', id: handle }],
    terminalOwnership: 'created'
  })
  db.remoteAuthority.markRemoteAttachmentReady(dispatchId)
  db.remoteAttachments.recordRemoteAttachmentStage({
    dispatchId,
    state: 'succeeded',
    stage: 'worker_reported'
  })
  const method = eraseRpcMethods(ORCHESTRATION_METHODS).find(
    (candidate) => candidate.name === 'orchestration.federationRelease'
  )
  if (!method || isStreamingMethod(method)) {
    throw new Error('orchestration.federationRelease not found')
  }
  return {
    runtime,
    handle,
    release: async () =>
      method.handler(method.params!.parse({ dispatchId }), {
        runtime,
        authenticatedCallerFingerprint: HOME_FINGERPRINT
      })
  }
}

describe.each([
  ['local', localRelease],
  ['connected server', connectedServerRelease]
])('an explicit %s worker release', (_path, prepare) => {
  it('closes the terminal only after the turn that sent worker_done ends', async () => {
    const { runtime, handle, release } = await prepare()
    const turn = deferred<WaitResult>()
    const wait = vi
      .spyOn(runtime.parts.input, 'waitForTerminal')
      .mockReset()
      .mockReturnValue(turn.promise)

    const released = release()
    await vi.waitFor(() =>
      expect(wait).toHaveBeenCalledWith(handle, expect.objectContaining({ condition: 'tui-idle' }))
    )
    expect(runtime.parts.tabClose.closeTerminal).not.toHaveBeenCalled()

    turn.resolve({
      handle,
      condition: 'tui-idle',
      satisfied: true,
      status: 'running',
      exitCode: null
    })

    await expect(released).resolves.toMatchObject({ state: 'released' })
    expect(runtime.parts.tabClose.closeTerminal).toHaveBeenCalledTimes(1)
  })

  it('releases anyway when the wait throws instead of ending', async () => {
    const { runtime, release } = await prepare()
    vi.spyOn(runtime.parts.input, 'waitForTerminal')
      .mockReset()
      .mockImplementation(() => {
        throw new Error('timeout')
      })

    await expect(release()).resolves.toMatchObject({ state: 'released' })
    expect(runtime.parts.tabClose.closeTerminal).toHaveBeenCalledTimes(1)
  })
})
