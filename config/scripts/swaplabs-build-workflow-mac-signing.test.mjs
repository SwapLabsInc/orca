import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { jobs, runWorkflowShell, stepNamed } from './swaplabs-build-workflow-shell.mjs'

// LOCAL: runs the mac leg's post-upload check as the workflow does. A manifest that does not
// verify must not stay where a live release's installed builds fetch it.

const VERSION = '1.4.197-swaplabs.202609241530'
const COMMIT = 'abcdef012345'
const SCRIPT = fileURLToPath(new URL('./swaplabs-mac-update-manifest.mjs', import.meta.url))
const ARM64 = [
  'orca-macos-arm64.zip',
  'swaplabs-update-mac-arm64.json',
  'swaplabs-update-mac-arm64.json.sig'
]
const X64 = [
  'orca-macos-x64.zip',
  'swaplabs-update-mac-x64.json',
  'swaplabs-update-mac-x64.json.sig'
]
const RELEASE = ['orca-macos-x64.dmg', 'orca-macos-arm64.dmg', ...ARM64, ...X64]
// `gh release view` lists $ASSETS minus what delete-asset removed; `gh release download` copies
// the fixtures into --dir.
const mock = `gh() {
  case "$*" in
    "release view "*)
      for name in $ASSETS; do
        grep -qx "$name" "$RUNNER_TEMP/deleted" 2>/dev/null || printf '%s\\n' "$name"
      done
      ;;
    "release download "*)
      dir=""
      while [ $# -gt 0 ]; do
        if [ "$1" = "--dir" ]; then dir="$2"; fi
        shift
      done
      cp "$FIXTURES"/* "$dir"/
      ;;
    "release delete-asset "*)
      echo "$4" >>"$RUNNER_TEMP/deleted"
      echo "deleted $4"
      ;;
    *) return 1 ;;
  esac
}
sleep() { :; }`

describe('swaplabs fork build macOS asset verification', () => {
  const verify = stepNamed(jobs['build-mac'], 'Verify the macOS assets published')
  const directories = []

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  /** Both slices' zips, each with the manifest and signature the real script emits for it. */
  function uploadedRelease() {
    const directory = mkdtempSync(join(tmpdir(), 'swaplabs-mac-assets-'))
    directories.push(directory)
    const keys = generateKeyPairSync('ed25519')
    for (const arch of ['arm64', 'x64']) {
      const zip = join(directory, `orca-macos-${arch}.zip`)
      writeFileSync(zip, `zip bytes for ${arch}`)
      const emit = {
        arch,
        zip,
        'out-dir': directory,
        version: VERSION,
        commit: COMMIT,
        'designated-requirement':
          'identifier "com.stablyai.orca" and certificate leaf = H"0123456789abcdef0123456789abcdef01234567"'
      }
      execFileSync(
        process.execPath,
        [SCRIPT, 'emit', ...Object.entries(emit).flatMap(([name, value]) => [`--${name}`, value])],
        {
          env: {
            ...process.env,
            SWAPLABS_UPDATE_SIGNING_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'pem' })
          }
        }
      )
    }
    const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)
    return { directory, publicKey: publicKey.toString('base64') }
  }

  async function check(release, env = {}) {
    const result = await runWorkflowShell(verify.run, {
      mock,
      env: {
        TAG: 'swaplabs-v1.4.197+202609241530',
        VERSION,
        COMMIT,
        SIGNING_ENABLED: 'true',
        MAC_ARCH: 'arm64',
        ASSETS: RELEASE.join(' '),
        FIXTURES: release.directory,
        ORCA_SWAPLABS_UPDATE_PUBLIC_KEY: release.publicKey,
        ...env
      }
    })
    return {
      passed: result.exitCode === 0,
      deleted: (result.stdout.match(/^deleted .*$/gm) ?? []).sort()
    }
  }

  it('passes a slice whose zip, manifest and signature verify against the compiled-in key', async () => {
    expect(await check(uploadedRelease())).toEqual({ passed: true, deleted: [] })
  })

  it("fails and removes the slice's own manifest and signature when its zip is not the one signed for", async () => {
    const release = uploadedRelease()
    writeFileSync(join(release.directory, 'orca-macos-arm64.zip'), 'corrupted upload')

    expect(await check(release)).toEqual({
      passed: false,
      deleted: [
        'deleted swaplabs-update-mac-arm64.json',
        'deleted swaplabs-update-mac-arm64.json.sig'
      ]
    })
    expect(await check(release, { MAC_ARCH: 'x64' })).toEqual({ passed: true, deleted: [] })
  })

  it('fails and removes the manifest when it was signed by another key than the one compiled in', async () => {
    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' })

    expect(
      await check(uploadedRelease(), {
        ORCA_SWAPLABS_UPDATE_PUBLIC_KEY: other.subarray(-32).toString('base64')
      })
    ).toEqual({
      passed: false,
      deleted: [
        'deleted swaplabs-update-mac-arm64.json',
        'deleted swaplabs-update-mac-arm64.json.sig'
      ]
    })
  })

  // Why: latest-mac.yml hands the bundle to Squirrel.Mac, which refuses the fork's signature.
  it('fails a release that carries latest-mac.yml', async () => {
    const result = await check(uploadedRelease(), {
      ASSETS: [...RELEASE, 'latest-mac.yml'].join(' ')
    })
    expect(result.passed).toBe(false)
  })
})
