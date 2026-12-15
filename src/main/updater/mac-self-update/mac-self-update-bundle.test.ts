import { describe, expect, it } from 'vitest'
import type { ProcessResult, ProcessSpec } from '@orca/process-host/process-spec'
import {
  hashDesignatedRequirement,
  isIdentityBoundDesignatedRequirement,
  verifyStagedBundle
} from './mac-self-update-bundle'

const DR = 'identifier "com.stablyai.orca" and certificate leaf = H"abc123"'
const STAGED = '/Applications/.Orca-update-staging/Orca.app'
const VERSION = '1.4.197-swaplabs.202609251200'

type Step = { match: (spec: ProcessSpec) => boolean; result: Partial<ProcessResult> }

const isTool =
  (program: string, ...args: string[]) =>
  (spec: ProcessSpec) =>
    spec.program.endsWith(program) && args.every((arg) => spec.args?.includes(arg))

// What the macOS tools answer for a bundle that is the promised build, signed like the running app.
const HEALTHY: Step[] = [
  { match: isTool('codesign', '--verify', '--deep', '--strict', STAGED), result: {} },
  // Any other verification (one that dropped --deep or --strict) is not one the bundle passed.
  { match: isTool('codesign', '--verify'), result: { code: 1, stderr: 'not strict' } },
  {
    match: isTool('PlistBuddy', 'Print :CFBundleIdentifier'),
    result: { stdout: 'com.stablyai.orca\n' }
  },
  {
    match: isTool('PlistBuddy', 'Print :CFBundleShortVersionString'),
    result: { stdout: `${VERSION}\n` }
  },
  { match: isTool('codesign', '-d'), result: { stderr: `designated => ${DR}\n` } }
]

/** The first step that matches answers; an unscripted call fails, so nothing passes by default. */
function verifyWith(steps: Step[]): Promise<void> {
  return verifyStagedBundle(
    STAGED,
    {
      bundleId: 'com.stablyai.orca',
      version: VERSION,
      designatedRequirementSha256: hashDesignatedRequirement(DR)
    },
    async (spec) => ({
      code: 0,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      ...(steps.find((step) => step.match(spec))?.result ?? { code: 1 })
    })
  )
}

describe('a staged bundle', () => {
  it('may replace the running app when it is the promised build under the same identity', async () => {
    await expect(verifyWith(HEALTHY)).resolves.toBeUndefined()
  })

  it.each([
    [
      'a broken signature',
      { match: isTool('codesign', '--verify'), result: { code: 1, stderr: 'invalid signature' } },
      'bundle-signature-invalid'
    ],
    [
      'another bundle identifier',
      {
        match: isTool('PlistBuddy', 'Print :CFBundleIdentifier'),
        result: { stdout: 'com.other\n' }
      },
      'bundle-identity-mismatch'
    ],
    [
      'another version',
      {
        match: isTool('PlistBuddy', 'Print :CFBundleShortVersionString'),
        result: { stdout: '1.4.196\n' }
      },
      'bundle-version-mismatch'
    ],
    // compareAppVersions answers 0 for what it cannot parse, which would read as a match.
    [
      'a version that is not one',
      {
        match: isTool('PlistBuddy', 'Print :CFBundleShortVersionString'),
        result: { stdout: 'not-a-version\n' }
      },
      'bundle-version-mismatch'
    ],
    [
      'another signing identity',
      { match: isTool('codesign', '-d'), result: { stdout: 'designated => cdhash H"00"\n' } },
      'signing-identity-mismatch'
    ]
  ])('is refused with %s', async (_label, override, reason) => {
    await expect(verifyWith([override, ...HEALTHY])).rejects.toMatchObject({ reason })
  })
})

// An ad-hoc requirement names one binary, so no later build could ever match it.
it('takes only a requirement that names a certificate as a signing identity', () => {
  expect(isIdentityBoundDesignatedRequirement(DR)).toBe(true)
  expect(isIdentityBoundDesignatedRequirement('cdhash H"0011"')).toBe(false)
  expect(isIdentityBoundDesignatedRequirement('identifier "com.stablyai.orca"')).toBe(false)
})
