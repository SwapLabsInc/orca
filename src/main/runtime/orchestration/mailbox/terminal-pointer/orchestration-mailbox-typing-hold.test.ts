import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkBoundMailbox } from './orchestration-mailbox-check.test-fixture'
import {
  createBoundRun,
  createDatabase,
  createRuntime,
  driveToLiveIdle,
  insertDirectRunMessage,
  PTY_ID,
  temporaryDirectories
} from './orchestration-mailbox-notification-test-harness'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => tmpdir()), isPackaged: false },
  BrowserWindow: { fromId: vi.fn(() => null) },
  ipcMain: { on: vi.fn(), removeListener: vi.fn() },
  webContents: { fromId: vi.fn(() => null) }
}))

const POINTER = expect.stringContaining('You have 1 orchestration message.')

async function idleCoordinator(prefix: string) {
  vi.useFakeTimers()
  const db = createDatabase(prefix)
  const { runtime, write } = await createRuntime(db)
  const run = createBoundRun(db, 'Typing hold Run')
  await driveToLiveIdle(runtime)
  const arrive = () => {
    const message = insertDirectRunMessage(db, run.id, 'task finished')
    runtime.parts.mail.notifyMessageArrived(`run:${run.id}`, 'status')
    return message
  }
  // Every client's keys reach the runtime through this record (desktop IPC, remote and mobile RPC).
  const type = (data: string) =>
    runtime.parts.records.terminalRunFacts.recordInput(PTY_ID, 'driving', data)
  const writes = () => write.mock.calls.map(([, data]) => String(data))
  return { db, runtime, arrive, type, writes }
}

describe('mailbox pointer and the user typing to the agent', () => {
  afterEach(() => {
    vi.useRealTimers()
    for (const directory of temporaryDirectories.splice(0)) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  // Shift+Enter (ESC CR) adds a line to the draft; only a bare Enter sends it.
  it.each([
    ['sent', ' auth\r', 3_000, 4_000],
    ['left unsent', ' auth\x1b\r', 110_000, 12_000]
  ])(
    'is not typed into a prompt the user is writing, and is typed once after it: draft %s',
    async (_label, finish, stillHeldMs, typedByMs) => {
      const { db, arrive, type, writes } = await idleCoordinator('orca-typing-hold-pointer-')
      type('refactor the')
      arrive()
      await vi.advanceTimersByTimeAsync(3_000)
      type(finish)
      await vi.advanceTimersByTimeAsync(stillHeldMs)
      expect(writes()).toEqual([])

      await vi.advanceTimersByTimeAsync(typedByMs)
      expect(writes()).toEqual([POINTER, '\r'])
      await vi.advanceTimersByTimeAsync(120_000)
      expect(writes()).toEqual([POINTER, '\r'])
      db.close()
    }
  )

  // Why: keys typed after the pointer text share its composer, so its Enter would send them too.
  it('never submits what the user typed behind the pointer, and keeps its mail for check', async () => {
    const { db, runtime, arrive, type, writes } = await idleCoordinator('orca-typing-enter-delay-')
    const message = arrive()
    await vi.advanceTimersByTimeAsync(100)
    expect(writes()).toEqual([POINTER])

    type('w')
    await vi.advanceTimersByTimeAsync(125_000)

    expect(writes()).toEqual([POINTER])
    expect(db.inbox.getMessageById(message.id)).toMatchObject({ read: 0, pointer_enter_pending: 0 })
    expect((await checkBoundMailbox(runtime)).count).toBe(1)
    db.close()
  })
})
