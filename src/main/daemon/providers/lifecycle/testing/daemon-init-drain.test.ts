import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FAKE_RUNTIME_DIR } from './daemon-init-test-harness'

const {
  isPackagedMock,
  forkMock,
  isDaemonStaleForCurrentBundleMock,
  killStaleDaemonMock,
  daemonClientMock,
  spawnerInstances,
  trackDaemonReplacedMock,
  importFresh,
  mockConnectedAdoptionClientOnce,
  installDefaultNetConnectStub,
  moduleFactories
} = await vi.hoisted(async () =>
  (await import('./daemon-init-test-harness')).createDaemonInitMocks()
)

const hostImage = vi.hoisted((): { verdict: 'not-ephemeral' | 'severed' } => ({
  verdict: 'not-ephemeral'
}))

const drainMocks = vi.hoisted(() => ({
  isDaemonDrainEnabledForLaunch: vi.fn(() => true),
  prepareDaemonDrain: vi.fn(),
  recoverUncommittedDaemonDrains: vi.fn(() => 0),
  abandonDaemonDrain: vi.fn(() => false),
  listDaemonDrainSlots: vi.fn(() => []),
  removeDeadDaemonDrainSlot: vi.fn(async () => false),
  readVerifiedDaemonPid: vi.fn(async () => ({ pid: 4242, launchNonce: 'old' }))
}))

// Upstream's live handover (#57651) runs first; `declined` is an incumbent it could not move.
type HandoverResult =
  | { status: 'declined' }
  | { status: 'handed-over'; handle: { shutdown(): Promise<void> } }
const liveHandover = vi.hoisted(() => ({
  attempt: vi.fn<() => Promise<HandoverResult>>(async () => ({ status: 'declined' }))
}))

vi.mock('fs', () => moduleFactories.fs())
vi.mock('child_process', async (importOriginal) =>
  moduleFactories.childProcess(await importOriginal<Record<string, unknown>>())
)
// Why the original too: upstream's proxy rules build a `net.BlockList` at import.
vi.mock('net', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...moduleFactories.net()
}))
vi.mock('../../../health/daemon-health', () => moduleFactories.daemonHealth())
vi.mock('../../../endpoint/identity/daemon-pid-identity', () => ({
  ...moduleFactories.daemonPidIdentity(),
  readVerifiedDaemonPid: drainMocks.readVerifiedDaemonPid
}))
vi.mock('../../../permissions/daemon-tcc-attribution', () => moduleFactories.daemonTccAttribution())
vi.mock('../../../launch/daemon-bundle-staleness', () => moduleFactories.daemonBundleStaleness())
vi.mock('../../../launch/daemon-stale-kill', () => moduleFactories.daemonStaleKill())
vi.mock('../../../endpoint/identity/daemon-process-start-time', () =>
  moduleFactories.daemonProcessStartTime()
)
vi.mock('../../../endpoint/identity/daemon-pid-file-parse', () =>
  moduleFactories.daemonPidFileParse()
)
vi.mock('../../../transport/client/daemon-client', () => moduleFactories.client())
vi.mock('../../../observability/daemon-lifecycle-event', () =>
  moduleFactories.daemonLifecycleEvent()
)
vi.mock('../../../launch/daemon-spawner', () => moduleFactories.daemonSpawner())
vi.mock('../../adapter/daemon-pty-adapter', () => {
  const { DaemonPtyAdapter } = moduleFactories.daemonPtyAdapter()
  // Upstream #58275 starts its stale-daemon recheck after adoption; its harness predates that.
  return {
    DaemonPtyAdapter: class extends DaemonPtyAdapter {
      readonly watchStaleBundleDaemon = vi.fn()
    }
  }
})
vi.mock('../../../../ipc/pty/provider/registry', () => moduleFactories.ptyProviderRegistry())
vi.mock('../../../../ipc/pty/provider/listener-lifecycle', () =>
  moduleFactories.ptyListenerLifecycle()
)
vi.mock('../../../executable-host/linux/daemon-host-image', () => ({
  inspectDaemonHostImage: () => ({
    verdict: hostImage.verdict,
    pid: 4242,
    linuxStartTicks: '777',
    bootId: 'boot-1'
  })
}))
vi.mock('../../../launch/daemon-drain', () => ({
  isDaemonDrainEnabledForLaunch: drainMocks.isDaemonDrainEnabledForLaunch,
  prepareDaemonDrain: drainMocks.prepareDaemonDrain,
  recoverUncommittedDaemonDrains: drainMocks.recoverUncommittedDaemonDrains,
  abandonDaemonDrain: drainMocks.abandonDaemonDrain,
  listDaemonDrainSlots: drainMocks.listDaemonDrainSlots,
  removeDeadDaemonDrainSlot: drainMocks.removeDeadDaemonDrainSlot
}))

// A daemon with live sessions declines upstream's idle retirement (#67821), whose own probes the
// harness's net mock cannot answer.
vi.mock('../../../launch/daemon-protocol-cleanup', () => ({
  cleanupDaemonForProtocol: vi.fn(async () => ({ cleaned: false, killedCount: 0 }))
}))

vi.mock('../../../launch/daemon-live-handover', () => ({
  createSameProtocolHandoverAttempt: () => liveHandover.attempt,
  tryCrossProtocolDaemonHandover: vi.fn(async () => false)
}))

const HAND_OVER = {
  slot: {
    protocolVersion: 36,
    socketPath: '/fake/daemon/drain-v36-0123abcd.sock',
    tokenPath: '/fake/daemon/drain-v36-0123abcd.token',
    pidPath: '/fake/daemon/drain-v36-0123abcd.pid'
  },
  incumbent: { dev: 64769n, ino: 1234n }
}

type Launcher = (socketPath: string, tokenPath: string) => Promise<{ shutdown(): Promise<void> }>

// Only the severed-AppImage path counts sessions; a stale bundle is asked to retire if idle.
function mockStaleDaemonWithLiveSessions(countsSessions = false): void {
  mockConnectedAdoptionClientOnce()
  if (countsSessions) {
    daemonClientMock.mockImplementationOnce(function MockDaemonClient() {
      return {
        ensureConnected: vi.fn(async () => {}),
        ensureConnectedWithin: vi.fn(async () => {}),
        request: vi.fn(async (method: string) =>
          method === 'listSessions'
            ? { sessions: [{ sessionId: 'wt-1@@live', isAlive: true }] }
            : {}
        ),
        disconnect: vi.fn()
      }
    })
  }
  isPackagedMock.mockReturnValue(true)
  isDaemonStaleForCurrentBundleMock.mockReturnValueOnce(true)
}

function readyChild(): unknown {
  return {
    pid: 12345,
    on(event: string, cb: (arg?: unknown) => void) {
      if (event === 'message') {
        queueMicrotask(() => cb({ type: 'ready', pid: 12345, startedAtMs: 1_000_000 }))
      }
      return this
    },
    off() {
      return this
    },
    disconnect: vi.fn(),
    unref: vi.fn()
  }
}

describe('daemon-init: draining a stale daemon with live sessions', () => {
  beforeEach(() => {
    installDefaultNetConnectStub()
  })

  afterEach(() => {
    hostImage.verdict = 'not-ephemeral'
    vi.clearAllMocks()
  })

  // The mocked spawner never launches, so the launcher's first call is the one made here.
  async function firstLauncher(): Promise<Launcher> {
    const mod = await importFresh()
    await mod.initDaemonPtyProvider()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the harness records the launcher createOutOfProcessLauncher built, whose signature Launcher narrows.
    return spawnerInstances.at(-1)!.launcher as Launcher
  }

  it('hands the endpoint over instead of killing or preserving the daemon', async () => {
    const launcher = await firstLauncher()
    mockStaleDaemonWithLiveSessions()
    drainMocks.prepareDaemonDrain.mockResolvedValueOnce(HAND_OVER)
    forkMock.mockImplementationOnce(readyChild)

    await launcher('/fake/socket', '/fake/token')

    expect(drainMocks.prepareDaemonDrain).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeDir: FAKE_RUNTIME_DIR,
        socketPath: '/fake/socket',
        tokenPath: '/fake/token',
        pid: 4242,
        launchNonce: 'old'
      })
    )
    expect(killStaleDaemonMock).not.toHaveBeenCalled()
    expect(trackDaemonReplacedMock).not.toHaveBeenCalled()
    // An interrupted drain is undone before the incumbent's record is read for this one.
    expect(drainMocks.recoverUncommittedDaemonDrains.mock.invocationCallOrder[0]).toBeLessThan(
      drainMocks.prepareDaemonDrain.mock.invocationCallOrder[0]
    )
    expect(forkMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining(['--handed-over-endpoint', '64769:1234']),
      expect.anything()
    )
  })

  it('drains nothing when the live handover already moved the sessions', async () => {
    const launcher = await firstLauncher()
    mockStaleDaemonWithLiveSessions()
    const handedOver = { shutdown: vi.fn(async () => {}) }
    liveHandover.attempt.mockResolvedValueOnce({ status: 'handed-over', handle: handedOver })

    await expect(launcher('/fake/socket', '/fake/token')).resolves.toBe(handedOver)

    expect(drainMocks.prepareDaemonDrain).not.toHaveBeenCalled()
    expect(forkMock).not.toHaveBeenCalled()
  })

  it('drains a stale daemon whose AppImage files are gone instead of falling back locally', async () => {
    const launcher = await firstLauncher()
    mockStaleDaemonWithLiveSessions(true)
    hostImage.verdict = 'severed'
    drainMocks.prepareDaemonDrain.mockResolvedValueOnce(HAND_OVER)
    forkMock.mockImplementationOnce(readyChild)

    const handle = await launcher('/fake/socket', '/fake/token')

    expect(handle).not.toHaveProperty('mode')
    expect(killStaleDaemonMock).not.toHaveBeenCalled()
    expect(forkMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining(['--handed-over-endpoint', '64769:1234']),
      expect.anything()
    )
  })

  it('leaves a daemon that took the endpoint after a failed handover alone', async () => {
    const launcher = await firstLauncher()
    daemonClientMock.mockImplementationOnce(function MockAdoptionClient() {
      return {
        ensureConnected: vi.fn(async () => {}),
        ensureConnectedWithin: vi.fn(async () => {}),
        request: vi.fn(),
        // The stale incumbent the preflight judged; the endpoint's owner is 4242 by now.
        getDaemonIdentity: () => ({ pid: 999, launchNonce: 'stale' }),
        disconnect: vi.fn()
      }
    })
    isPackagedMock.mockReturnValue(true)
    isDaemonStaleForCurrentBundleMock.mockReturnValueOnce(true)

    await launcher('/fake/socket', '/fake/token')

    expect(drainMocks.prepareDaemonDrain).not.toHaveBeenCalled()
    expect(forkMock).not.toHaveBeenCalled()
  })

  it('preserves the daemon as before when the hand-over cannot be prepared', async () => {
    const launcher = await firstLauncher()
    mockStaleDaemonWithLiveSessions()
    drainMocks.prepareDaemonDrain.mockResolvedValueOnce(null)

    await launcher('/fake/socket', '/fake/token')

    expect(drainMocks.prepareDaemonDrain).toHaveBeenCalledOnce()
    expect(killStaleDaemonMock).not.toHaveBeenCalled()
    expect(forkMock).not.toHaveBeenCalled()
  })

  it('drains on the first launch only, never on a respawn under a live router', async () => {
    const launcher = await firstLauncher()
    await launcher('/fake/socket', '/fake/token')
    mockStaleDaemonWithLiveSessions()

    await launcher('/fake/socket', '/fake/token')

    expect(drainMocks.prepareDaemonDrain).not.toHaveBeenCalled()
    expect(forkMock).not.toHaveBeenCalled()
  })

  it('takes the hand-over back when the fresh daemon fails to start', async () => {
    const launcher = await firstLauncher()
    mockStaleDaemonWithLiveSessions()
    drainMocks.prepareDaemonDrain.mockResolvedValueOnce(HAND_OVER)
    forkMock.mockImplementationOnce(() => {
      throw new Error('fork failed')
    })

    await expect(launcher('/fake/socket', '/fake/token')).rejects.toThrow()

    expect(drainMocks.abandonDaemonDrain).toHaveBeenCalledWith(
      HAND_OVER,
      '/fake/socket',
      expect.stringMatching(/daemon-v\d+\.pid$/)
    )
  })
})
