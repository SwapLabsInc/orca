import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// LOCAL: the one-time tool that writes the fork's signing keys, run as a maintainer runs it.

const SCRIPT = fileURLToPath(new URL('./swaplabs-mac-signing-setup.mjs', import.meta.url))
const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const IN_REPOSITORY = join(REPO_ROOT, 'config', 'never-keys')
const hasOpenssl = spawnSync('openssl', ['version']).status === 0
const KEY_FILES = [
  'swaplabs-update-signing-key.pem',
  'swaplabs-mac-cert.p12',
  'swaplabs-mac-cert.password'
]

describe('swaplabs mac signing setup', () => {
  let directory
  const setup = (outDir) =>
    spawnSync(process.execPath, [SCRIPT, '--out-dir', outDir], { encoding: 'utf8' })

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'swaplabs-signing-'))
  })

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true })
    // Only there when the check this guards is broken; never leave keys in a checkout.
    rmSync(IN_REPOSITORY, { recursive: true, force: true })
  })

  // Where the files land is decided by the filesystem, not by how the path is spelled.
  it('writes no key inside the repository, however the output directory is spelled', () => {
    symlinkSync(join(REPO_ROOT, 'config'), join(directory, 'link'), 'junction')
    mkdirSync(join(directory, 'sub'))

    for (const outDir of [
      IN_REPOSITORY,
      join(directory, 'link', 'never-keys'),
      join(directory, 'sub', '..', 'link', 'never-keys')
    ]) {
      const result = setup(outDir)
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('inside the repository')
    }
    expect(existsSync(IN_REPOSITORY)).toBe(false)
  })

  // Why: installed builds accept only the key they were compiled with, so a key written over is
  // a fleet that can no longer update.
  it.skipIf(!hasOpenssl || process.platform === 'win32')(
    'writes the keys private to their owner and never writes over them',
    () => {
      const outDir = join(directory, 'keys')
      const first = setup(outDir)
      expect(first.status, first.stderr).toBe(0)
      const signingKey = readFileSync(join(outDir, KEY_FILES[0]), 'utf8')
      expect(signingKey).toContain('BEGIN PRIVATE KEY')
      for (const name of KEY_FILES) {
        expect(statSync(join(outDir, name)).mode & 0o777).toBe(0o600)
        expect(first.stdout).not.toContain(readFileSync(join(outDir, name), 'utf8'))
      }
      // The loose RSA key lives on only inside the .p12.
      expect(existsSync(join(outDir, 'swaplabs-mac-cert.key'))).toBe(false)

      expect(setup(outDir).status).toBe(1)
      expect(readFileSync(join(outDir, KEY_FILES[0]), 'utf8')).toBe(signingKey)
    }
  )
})
