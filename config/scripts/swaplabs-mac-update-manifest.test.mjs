import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { verifyMacSelfUpdateManifest } from '../../src/main/updater/mac-self-update/mac-self-update-manifest'

// LOCAL: the pipeline's half of the macOS update contract, driven as the workflow drives it:
// through the CLI. What it emits is read back by the app's own verifier.

const SCRIPT = fileURLToPath(new URL('./swaplabs-mac-update-manifest.mjs', import.meta.url))
const VERSION = '1.4.197-swaplabs.202609241530'
const COMMIT = 'abcdef012345'
const DR = `identifier "com.stablyai.orca" and certificate leaf = H"0123456789abcdef0123456789abcdef01234567"`
const ZIP_BYTES = Buffer.from('not really a zip, but 34 bytes long')

describe('swaplabs macOS update manifest CLI', () => {
  let directory
  let zip
  let manifest
  let signingKey
  let publicKey

  const run = (command, options, env = {}) =>
    spawnSync(
      process.execPath,
      [
        SCRIPT,
        command,
        ...Object.entries(options).flatMap(([name, value]) => [`--${name}`, value])
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          SWAPLABS_UPDATE_SIGNING_KEY: '',
          ORCA_SWAPLABS_UPDATE_PUBLIC_KEY: '',
          ...env
        }
      }
    )
  const emit = (requirement = DR) =>
    run(
      'emit',
      {
        arch: 'arm64',
        zip,
        version: VERSION,
        commit: COMMIT,
        'out-dir': directory,
        'released-at': '2026-09-24T15:30:00.000Z',
        'designated-requirement': requirement
      },
      { SWAPLABS_UPDATE_SIGNING_KEY: signingKey }
    )
  const verify = (overrides = {}) =>
    run(
      'verify',
      {
        arch: 'arm64',
        zip,
        manifest,
        signature: `${manifest}.sig`,
        commit: COMMIT,
        version: overrides.version ?? VERSION
      },
      { ORCA_SWAPLABS_UPDATE_PUBLIC_KEY: overrides.publicKey ?? publicKey }
    )

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'swaplabs-manifest-'))
    zip = join(directory, 'orca-macos-arm64.zip')
    manifest = join(directory, 'swaplabs-update-mac-arm64.json')
    writeFileSync(zip, ZIP_BYTES)
    const keys = generateKeyPairSync('ed25519')
    signingKey = keys.privateKey.export({ type: 'pkcs8', format: 'pem' })
    publicKey = execFileSync(process.execPath, [SCRIPT, 'public-key'], {
      encoding: 'utf8',
      env: { ...process.env, SWAPLABS_UPDATE_SIGNING_KEY: signingKey }
    }).trim()
  })

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  it('emits a manifest and signature the app installs from, with the key it prints for the app', () => {
    const emitted = emit()
    expect(emitted.status, emitted.stderr).toBe(0)

    const sha512 = createHash('sha512').update(ZIP_BYTES).digest('base64')
    const requirementSha256 = createHash('sha256').update(DR).digest('hex')
    expect(readFileSync(manifest, 'utf8')).toBe(
      `{"schema":1,"source":"swaplabs","version":"${VERSION}","arch":"arm64","file":"orca-macos-arm64.zip",` +
        `"size":35,"sha512":"${sha512}","bundleId":"com.stablyai.orca","commit":"${COMMIT}",` +
        `"designatedRequirementSha256":"${requirementSha256}","releasedAt":"2026-09-24T15:30:00.000Z"}`
    )
    const accepted = verifyMacSelfUpdateManifest(
      readFileSync(manifest),
      readFileSync(`${manifest}.sig`, 'utf8'),
      createPublicKey({
        key: Buffer.concat([
          Buffer.from('302a300506032b6570032100', 'hex'),
          Buffer.from(publicKey, 'base64')
        ]),
        format: 'der',
        type: 'spki'
      }),
      {
        arch: 'arm64',
        bundleId: 'com.stablyai.orca',
        currentVersion: '1.4.197-swaplabs.202609231000',
        expectedVersion: null,
        allowDowngrade: false,
        runningDesignatedRequirementSha256: requirementSha256
      }
    )
    expect(accepted).toMatchObject({ version: VERSION, size: 35, sha512 })
    expect(verify().status).toBe(0)
  })

  it('refuses to verify a zip, a key or a version other than the ones the manifest was signed for', () => {
    expect(emit().status).toBe(0)

    const otherKey = generateKeyPairSync('ed25519').publicKey.export({
      type: 'spki',
      format: 'der'
    })
    expect(verify({ publicKey: otherKey.subarray(-32).toString('base64') }).status).toBe(1)
    expect(verify({ publicKey: '' }).status).toBe(1)
    expect(verify({ version: '1.4.197-swaplabs.202609241531' }).status).toBe(1)

    const signed = readFileSync(manifest, 'utf8')
    writeFileSync(manifest, signed.replace('"size":35', '"size":36'))
    expect(verify().status).toBe(1)
    writeFileSync(manifest, signed)
    writeFileSync(zip, 'not really a zip, but 34 bytes lonG')
    expect(verify().status).toBe(1)
  })

  // Why: an ad-hoc requirement pins one binary, so an installed app could never match the next build.
  it.each([
    ['no signing key', DR, ''],
    ['an ad-hoc signed bundle', 'cdhash H"0123456789abcdef0123456789abcdef01234567"', null],
    ['another bundle id', 'identifier "com.example.other" and anchor apple', null]
  ])('emits nothing for %s', (_label, requirement, key) => {
    signingKey = key ?? signingKey
    expect(emit(requirement).status).toBe(1)
    expect(() => readFileSync(manifest)).toThrow()
  })
})
