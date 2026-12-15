import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { downloadVerifiedReleaseZip } from './mac-self-update-download'

const sha512 = (bytes: Buffer): string => createHash('sha512').update(bytes).digest('base64')

describe('mac self-update download', () => {
  let dir: string
  let destination: string
  const payload = Buffer.from('x'.repeat(10_000), 'utf8')
  const download = (size: number, expectedSha512: string): Promise<void> =>
    downloadVerifiedReleaseZip({
      fetchAsset: async () => new Response(new Uint8Array(payload)),
      url: 'https://example.invalid/orca-macos-arm64.zip',
      destinationPath: destination,
      size,
      sha512: expectedSha512
    })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'orca-mac-self-update-'))
    destination = join(dir, 'downloads', 'orca-macos-arm64.zip')
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps a download whose size and sha512 are the ones the signed manifest promised', async () => {
    await download(payload.length, sha512(payload))
    expect(readFileSync(destination).equals(payload)).toBe(true)
  })

  it.each([
    ['more bytes than promised', payload.length - 1, sha512(payload), 'download-size-mismatch'],
    ['a different checksum', payload.length, sha512(Buffer.from('other')), 'download-hash-mismatch']
  ])('removes a download with %s', async (_label, size, expectedSha512, reason) => {
    await expect(download(size, expectedSha512)).rejects.toMatchObject({ reason })
    expect(existsSync(destination)).toBe(false)
  })
})
