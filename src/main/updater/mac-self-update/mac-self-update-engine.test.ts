import { generateKeyPairSync, sign } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { MacSelfUpdateEngine } from './mac-self-update-engine'
import { createMacSelfUpdatePublicKey } from './mac-self-update-manifest'
import { resolveMacSelfUpdatePaths } from './mac-self-update-paths'

vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

const RELEASE = 'https://github.com/SwapLabsInc/orca/releases/download'
const DR_SHA256 = 'a'.repeat(64)

/** The real engine over a release whose manifest the trusted key signed for `servedVersion`. */
function engineFor(servedVersion: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const manifest = Buffer.from(
    JSON.stringify({
      schema: 1,
      source: 'swaplabs',
      version: servedVersion,
      arch: 'arm64',
      file: 'orca-macos-arm64.zip',
      size: 2048,
      sha512: `${'A'.repeat(86)}==`,
      bundleId: 'com.stablyai.orca',
      commit: 'abcdef123456',
      designatedRequirementSha256: DR_SHA256,
      releasedAt: '2026-09-25T12:00:00Z'
    })
  )
  const fetched: string[] = []
  const spawnHelper = vi.fn()
  const engine = new MacSelfUpdateEngine({
    publicKey: createMacSelfUpdatePublicKey(
      publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64')
    ),
    arch: 'arm64',
    bundleId: 'com.stablyai.orca',
    paths: resolveMacSelfUpdatePaths({
      executablePath: '/nonexistent/Orca.app/Contents/MacOS/Orca',
      userDataPath: '/nonexistent/userData'
    }),
    getCurrentVersion: () => '1.4.197-swaplabs.202609261200',
    readRunningBundleSignature: async () => ({ designatedRequirementSha256: DR_SHA256 }),
    fetchAsset: async (url) => {
      fetched.push(url)
      return new Response(
        url.endsWith('.sig') ? sign(null, manifest, privateKey).toString('base64') : manifest
      )
    },
    run: async () => ({ code: 1, signal: null, stdout: '', stderr: '', timedOut: false }),
    spawnHelper,
    requestQuit: () => undefined,
    getPid: () => 1234
  })
  engine.on('error', () => undefined)
  return { engine, fetched, spawnHelper }
}

// Why: a pinned build may go back a version, so an older signed manifest replayed under another
// release's tag must not pass as that release.
it("installs a pinned release's own version or nothing", async () => {
  const pinnedTag = `${RELEASE}/swaplabs-v1.4.197%2B202609251200`
  const replayed = engineFor('1.4.197-swaplabs.202609231000')
  replayed.engine.allowDowngrade = true
  replayed.engine.setFeedURL({ provider: 'generic', url: pinnedTag })

  await expect(replayed.engine.checkForUpdates()).rejects.toMatchObject({
    reason: 'version-mismatch'
  })
  await expect(replayed.engine.downloadUpdate()).rejects.toMatchObject({ reason: 'nothing-staged' })
  replayed.engine.quitAndInstall()
  expect(replayed.fetched.filter((url) => url.endsWith('.zip'))).toEqual([])
  expect(replayed.spawnHelper).not.toHaveBeenCalled()

  const genuine = engineFor('1.4.197-swaplabs.202609251200')
  genuine.engine.allowDowngrade = true
  genuine.engine.setFeedURL({ provider: 'generic', url: pinnedTag })
  const offered = vi.fn()
  genuine.engine.on('update-available', offered)
  await genuine.engine.checkForUpdates()
  expect(offered).toHaveBeenCalledWith(
    expect.objectContaining({ version: '1.4.197-swaplabs.202609251200' })
  )
})
