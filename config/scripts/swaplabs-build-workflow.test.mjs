import { describe, expect, it } from 'vitest'
import { swapLabsTagToVersion } from '../../src/shared/updater/swaplabs-release'
import { jobs, runWorkflowShell, stepNamed } from './swaplabs-build-workflow-shell.mjs'

// LOCAL: runs the fork build workflow's own steps against a stand-in `gh`: the ones that decide
// what a release is called, whether it goes live, and what gets deleted. The macOS leg's
// verification has its own file, swaplabs-build-workflow-mac-signing.test.mjs.

// What SwapLabsInc/SwapLabs's pin automation accepts as a fork release tag.
const PIN_TAG_PATTERN =
  /^swaplabs-v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?\+[0-9]{12}(\.[0-9A-Za-z]+)*$/

describe('swaplabs fork build identity step', () => {
  const identity = stepNamed(jobs.preflight, 'Compute the fork build identity')
  const mock = `gh() {
    case "$*" in
      "release list "*) printf '%s\\n' "" ;;
      "api repos/SwapLabsInc/orca/git/matching-refs/tags/v "*)
        [ "$TAGS_FAIL" = 1 ] && return 1
        printf '%s\\n' "$TAGS" ;;
      *) return 1 ;;
    esac
  }`
  const run = (env) =>
    runWorkflowShell(identity.run, { mock, env: { TAGS: '', TAGS_FAIL: '0', ...env } })

  it('stamps the patch after the newest release tag, as a version and tag the app and the host pin read', async () => {
    const result = await run({ TAGS: 'v9.8.6\nv9.8.7' })
    expect(result.exitCode, `${result.stdout} ${result.stderr}`).toBe(0)
    const version = result.output.match(/^version=(.*)$/m)[1]
    const tag = result.output.match(/^tag=(.*)$/m)[1]
    expect(version).toMatch(/^9\.8\.8-swaplabs\.\d{12}$/)
    expect(tag).toMatch(PIN_TAG_PATTERN)
    expect(swapLabsTagToVersion(tag)).toBe(version)
  })

  // Why: without a release tag the base silently falls back to the stale package.json version.
  it.each([
    ['fails', { TAGS_FAIL: '1' }],
    ['finds no release version', { TAGS: 'vnext' }]
  ])('stops the build when the tag lookup %s', async (_name, env) => {
    const result = await run(env)
    expect(result.exitCode).not.toBe(0)
    expect(result.output).toBe('')
  })

  it('names a test build under a tag neither the app nor the host pin takes for a release', async () => {
    const result = await run({
      TAGS: 'v9.8.6\nv9.8.7',
      SWAPLABS_TEST_BUILD: 'true',
      GITHUB_REF_NAME: 'fork-test/single-source-updater',
      GITHUB_RUN_ID: '4242',
      GITHUB_RUN_ATTEMPT: '2'
    })
    expect(result.exitCode, `${result.stdout} ${result.stderr}`).toBe(0)
    const tag = result.output.match(/^tag=(.*)$/m)[1]
    expect(tag).toMatch(/^fork-test-9\.8\.8-swaplabs\.\d{12}-run4242\.2$/)
    expect(tag).not.toMatch(PIN_TAG_PATTERN)
    expect(swapLabsTagToVersion(tag)).toBeNull()
  })
})

describe('swaplabs fork build publish gate', () => {
  const verify = stepNamed(jobs.publish, 'Verify the Linux update manifests before going live')
  const version = '1.4.197-swaplabs.202609241530'
  const complete = [
    'latest-linux.yml',
    'latest-linux-arm64.yml',
    'orca-linux.AppImage',
    'orca-linux-arm64.AppImage'
  ]
  // `gh release download` writes both manifests, carrying whatever MANIFEST_VERSION says.
  const mock = `gh() {
    case "$*" in
      "release view "*) printf '%s\\n' $ASSETS ;;
      "release download "*)
        dir=""
        while [ $# -gt 0 ]; do
          if [ "$1" = "--dir" ]; then dir="$2"; fi
          shift
        done
        printf 'version: %s\\nreleaseDate: now\\n' "$MANIFEST_VERSION" >"$dir/latest-linux.yml"
        printf 'version: "%s"\\n' "$MANIFEST_VERSION" >"$dir/latest-linux-arm64.yml"
        ;;
      *) return 1 ;;
    esac
  }`
  const gate = (env = {}) =>
    runWorkflowShell(verify.run, {
      mock,
      env: {
        TAG: 'swaplabs-v1.4.197+202609241530',
        VERSION: version,
        ASSETS: complete.join(' '),
        MANIFEST_VERSION: version,
        ...env
      }
    })

  it('passes a draft that holds both manifests and AppImages at the stamped version', async () => {
    const result = await gate()
    expect(result.exitCode, `${result.stdout} ${result.stderr}`).toBe(0)
  })

  it.each(complete)('refuses to publish without %s', async (missing) => {
    const result = await gate({ ASSETS: complete.filter((name) => name !== missing).join(' ') })
    expect(result.exitCode).not.toBe(0)
  })

  // Why: an app installed from a manifest with the bare upstream version follows upstream.
  it('refuses a manifest whose version is not the stamped fork version', async () => {
    const result = await gate({ MANIFEST_VERSION: '1.4.197' })
    expect(result.exitCode).not.toBe(0)
  })

  it("never makes a tag live that is not a fork release's", async () => {
    const flip = stepNamed(jobs.publish, 'Publish the verified release')
    const echo = `gh() { echo "gh $*"; }`
    const refused = await runWorkflowShell(flip.run, {
      mock: echo,
      env: { TAG: 'fork-test-9.8.8-swaplabs.202612141700-run4242.2', NAME: 'TEST build' }
    })
    expect(refused.exitCode).not.toBe(0)
    expect(refused.stdout).not.toContain('gh release edit')
    const published = await runWorkflowShell(flip.run, {
      mock: echo,
      env: { TAG: 'swaplabs-v9.8.8+202612151700', NAME: 'n' }
    })
    expect(published.exitCode).toBe(0)
    expect(published.stdout).toContain(
      'gh release edit swaplabs-v9.8.8+202612151700 --repo SwapLabsInc/orca --draft=false --prerelease --title n'
    )
  })
})

describe('swaplabs fork build release deletion', () => {
  const deleted = (stdout) => stdout.match(/^deleted .*$/gm) ?? []

  it('discards the draft of a run that did not publish, and never a live release', async () => {
    const discard = stepNamed(jobs.cleanup, 'Discard the draft release')
    const mock = `gh() {
      case "$*" in
        "release view "*) printf '%s\\n' "$IS_DRAFT" ;;
        "release delete "*) echo "deleted $3" ;;
        *) return 1 ;;
      esac
    }`
    const run = (isDraft) =>
      runWorkflowShell(discard.run, { mock, env: { TAG: 't', IS_DRAFT: isDraft } })
    expect(deleted((await run('true')).stdout)).toEqual(['deleted t'])
    expect(deleted((await run('false')).stdout)).toEqual([])
    expect(deleted((await run('')).stdout)).toEqual([])
  })

  it('deletes old test drafts only, whatever the release list returns', async () => {
    const prune = stepNamed(jobs.publish, 'Delete old test drafts')
    const mock = `gh() {
      case "$*" in
        "release list "*) printf '%s\\n' $LISTED ;;
        "release delete "*) echo "deleted $3" ;;
        *) return 1 ;;
      esac
    }`
    const result = await runWorkflowShell(prune.run, {
      mock,
      env: {
        LISTED: 'fork-test-9.8.8-swaplabs.202612011700-run1.1 swaplabs-v9.8.8+202612011700 v9.8.7'
      }
    })
    expect(result.exitCode).toBe(0)
    expect(deleted(result.stdout)).toEqual(['deleted fork-test-9.8.8-swaplabs.202612011700-run1.1'])
  })
})
