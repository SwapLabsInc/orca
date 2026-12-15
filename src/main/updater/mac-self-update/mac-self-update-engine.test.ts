import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FIXTURE_FEED_URL,
  createMacSelfUpdateEngineFixture,
  type MacSelfUpdateEngineFixture
} from './mac-self-update-engine.fixture'

vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

type Emitted = { event: string; payload: unknown }

function recordEvents(engine: MacSelfUpdateEngineFixture['engine']): Emitted[] {
  const emitted: Emitted[] = []
  for (const event of [
    'checking-for-update',
    'update-available',
    'update-not-available',
    'error'
  ] as const) {
    engine.on(event, (payload: unknown) => emitted.push({ event, payload }))
  }
  return emitted
}

describe('MacSelfUpdateEngine', () => {
  let fixture: MacSelfUpdateEngineFixture | null = null

  afterEach(() => {
    fixture?.cleanup()
    fixture = null
  })

  it('reports not-available for a build that is not newer, and takes a pinned downgrade', async () => {
    fixture = createMacSelfUpdateEngineFixture({
      currentVersion: '1.4.197-swaplabs.202609261200'
    })
    const emitted = recordEvents(fixture.engine)
    fixture.engine.setFeedURL({ provider: 'generic', url: FIXTURE_FEED_URL })
    await fixture.engine.checkForUpdates()
    expect(emitted.map((entry) => entry.event)).toEqual([
      'checking-for-update',
      'update-not-available'
    ])

    fixture.engine.allowDowngrade = true
    await fixture.engine.checkForUpdates()
    expect(emitted.at(-1)).toMatchObject({ event: 'update-available' })
  })

  it('refuses a pinned build whose signed manifest installs another version than its tag', async () => {
    fixture = createMacSelfUpdateEngineFixture({ targetVersion: '1.4.197-swaplabs.202609251201' })
    fixture.engine.allowDowngrade = true
    fixture.engine.setFeedURL({ provider: 'generic', url: FIXTURE_FEED_URL })

    await expect(fixture.engine.checkForUpdates()).rejects.toMatchObject({
      reason: 'version-mismatch'
    })
  })

  it('refuses a manifest signed by another key', async () => {
    fixture = createMacSelfUpdateEngineFixture({ signWithForeignKey: true })
    const emitted = recordEvents(fixture.engine)
    fixture.engine.setFeedURL({ provider: 'generic', url: FIXTURE_FEED_URL })

    await expect(fixture.engine.checkForUpdates()).rejects.toMatchObject({
      reason: 'signature-invalid',
      presentation: { retryable: false }
    })
    expect(emitted.at(-1)).toMatchObject({
      event: 'error',
      payload: expect.objectContaining({ reason: 'signature-invalid' })
    })
    // Nothing verified means nothing to download.
    await expect(fixture.engine.downloadUpdate()).rejects.toMatchObject({
      reason: 'nothing-staged'
    })
  })
})
