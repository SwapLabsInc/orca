import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { MacSelfUpdateError } from './mac-self-update-failure'
import {
  createMacSelfUpdatePublicKey,
  verifyMacSelfUpdateManifest,
  type MacSelfUpdateExpectation
} from './mac-self-update-manifest'

const DR_SHA256 = 'a'.repeat(64)
const CURRENT = '1.4.197-swaplabs.202609241530'
const NEWER = '1.4.197-swaplabs.202609251200'
const OLDER = '1.4.197-swaplabs.202609231000'

function manifestBytes(overrides: Record<string, unknown> = {}): Buffer {
  return Buffer.from(
    JSON.stringify({
      schema: 1,
      source: 'swaplabs',
      version: NEWER,
      arch: 'arm64',
      file: 'orca-macos-arm64.zip',
      size: 123456,
      sha512: `${'A'.repeat(86)}==`,
      bundleId: 'com.stablyai.orca',
      commit: 'abcdef123456',
      designatedRequirementSha256: DR_SHA256,
      releasedAt: '2026-09-25T12:00:00Z',
      ...overrides
    }),
    'utf8'
  )
}

describe('mac self-update manifest verification', () => {
  let signingKey: KeyObject
  let publicKey: KeyObject
  let expectation: MacSelfUpdateExpectation

  const signed = (bytes: Buffer, key: KeyObject = signingKey): string =>
    sign(null, bytes, key).toString('base64')
  const reasonOf = (bytes: Buffer, signature: string, expected = expectation): string => {
    try {
      verifyMacSelfUpdateManifest(bytes, signature, publicKey, expected)
    } catch (error) {
      if (error instanceof MacSelfUpdateError) {
        return error.reason
      }
      throw error
    }
    return 'accepted'
  }
  const reasonOfSigned = (overrides: Record<string, unknown>, expected = expectation): string => {
    const bytes = manifestBytes(overrides)
    return reasonOf(bytes, signed(bytes), expected)
  }

  beforeEach(() => {
    const pair = generateKeyPairSync('ed25519')
    signingKey = pair.privateKey
    // The last 32 bytes of the SPKI DER are the raw Ed25519 key.
    const raw = pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)
    publicKey = createMacSelfUpdatePublicKey(raw.toString('base64'))
    expectation = {
      arch: 'arm64',
      bundleId: 'com.stablyai.orca',
      currentVersion: CURRENT,
      expectedVersion: null,
      allowDowngrade: false,
      runningDesignatedRequirementSha256: DR_SHA256
    }
  })

  it('accepts only bytes the release key signed, and reads nothing before that', () => {
    const bytes = manifestBytes()
    expect(reasonOf(bytes, signed(bytes))).toBe('accepted')

    const tampered = Buffer.from(bytes.toString('utf8').replace('123456', '123457'), 'utf8')
    expect(reasonOf(tampered, signed(bytes))).toBe('signature-invalid')
    expect(reasonOf(Buffer.from('not json'), signed(bytes))).toBe('signature-invalid')
    const otherKey = generateKeyPairSync('ed25519').privateKey
    expect(reasonOf(bytes, signed(bytes, otherKey))).toBe('signature-invalid')
    expect(reasonOf(bytes, '')).toBe('signature-invalid')
  })

  it.each([
    ['source', { source: 'upstream' }, 'source-mismatch'],
    ['arch', { arch: 'x64', file: 'orca-macos-x64.zip' }, 'arch-mismatch'],
    ['bundle id', { bundleId: 'com.example.other' }, 'bundle-id-mismatch'],
    ["version, when it is upstream's", { version: '1.4.198' }, 'source-mismatch'],
    [
      'signing identity',
      { designatedRequirementSha256: 'b'.repeat(64) },
      'signing-identity-mismatch'
    ],
    // The zip name becomes a path under the downloads folder and a URL under the release.
    ['zip name', { file: '../../orca-macos-arm64.zip' }, 'manifest-malformed'],
    // compareAppVersions answers 0 for what it cannot parse, which would read as the pinned version.
    ['version, when it is not one', { version: 'latest' }, 'manifest-malformed']
  ])("refuses a signed manifest whose %s is not this build's", (_label, overrides, reason) => {
    expect(reasonOfSigned(overrides)).toBe(reason)
  })

  it('never goes back a version on a routine check, and a pinned check installs its own version or nothing', () => {
    expect(reasonOfSigned({ version: OLDER })).toBe('version-not-newer')
    expect(reasonOfSigned({ version: CURRENT })).toBe('version-not-newer')

    const pinned = { ...expectation, allowDowngrade: true, expectedVersion: OLDER }
    expect(reasonOfSigned({ version: OLDER }, pinned)).toBe('accepted')
    expect(reasonOfSigned({ version: NEWER }, pinned)).toBe('version-mismatch')
  })
})
