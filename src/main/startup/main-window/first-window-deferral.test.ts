import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electronApp = new EventEmitter()

vi.mock('electron', () => ({ app: electronApp }))
vi.mock('../../browser/hidden-helper-window', () => ({ isHiddenHelperContents: () => false }))

describe('runAfterFirstWindowShown', () => {
  beforeEach(() => {
    vi.resetModules()
    electronApp.removeAllListeners()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs deferred tasks in order, one per event-loop turn, after first paint', async () => {
    const { runAfterFirstWindowShown } = await import('./first-window-deferral')
    let turn = 0
    let counting = true
    const countTurns = (): void => {
      turn += 1
      if (counting) {
        setImmediate(countTurns)
      }
    }
    const ranAt: [string, number][] = []
    for (const name of ['a', 'b', 'c']) {
      runAfterFirstWindowShown(() => ranAt.push([name, turn]), 60_000)
    }
    const window = Object.assign(new EventEmitter(), { webContents: {} })
    electronApp.emit('browser-window-created', {}, window)
    setImmediate(countTurns)
    window.emit('ready-to-show')
    expect(ranAt).toEqual([])

    await vi.waitFor(() => expect(ranAt).toHaveLength(3))
    counting = false
    expect(ranAt.map(([name]) => name)).toEqual(['a', 'b', 'c'])
    const turns = ranAt.map(([, at]) => at)
    expect(new Set(turns).size).toBe(3)
  })

  it('still runs every task when no window ever shows', async () => {
    const { runAfterFirstWindowShown } = await import('./first-window-deferral')
    vi.useFakeTimers()
    const ran: string[] = []
    runAfterFirstWindowShown(() => ran.push('a'), 5)
    runAfterFirstWindowShown(() => {
      throw new Error('boom')
    }, 5)
    runAfterFirstWindowShown(() => ran.push('c'), 10)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await vi.advanceTimersByTimeAsync(4)
    expect(ran).toEqual([])
    await vi.advanceTimersByTimeAsync(20)
    expect(ran).toEqual(['a', 'c'])
    warn.mockRestore()
  })

  // LOCAL: the self-update helper keeps whatever build writes the health marker. A renderer that
  // hangs or crashes before `ready-to-show` used to be certified by the 20 s fallback, so the
  // helper kept an unusable build and its rollback was pruned.
  it('never runs a window-only task on a timer, only once the window can show', async () => {
    const { runOnlyAfterFirstWindowShown } = await import('./first-window-deferral')
    vi.useFakeTimers()
    const task = vi.fn()
    runOnlyAfterFirstWindowShown(task)
    const window = Object.assign(new EventEmitter(), { webContents: {} })
    electronApp.emit('browser-window-created', {}, window)

    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(task).not.toHaveBeenCalled()

    window.emit('ready-to-show')
    await vi.advanceTimersByTimeAsync(0)
    expect(task).toHaveBeenCalledTimes(1)
    window.emit('ready-to-show')
    await vi.advanceTimersByTimeAsync(0)
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('never runs a window-only task when no window is created at all', async () => {
    const { runOnlyAfterFirstWindowShown } = await import('./first-window-deferral')
    vi.useFakeTimers()
    const task = vi.fn()
    runOnlyAfterFirstWindowShown(task)

    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(task).not.toHaveBeenCalled()
  })
})
