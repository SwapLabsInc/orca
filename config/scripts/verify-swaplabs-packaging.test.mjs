import { describe, expect, it } from 'vitest'
import {
  collectPackagedAppProblems,
  collectSwaplabsPackagingProblems
} from './verify-swaplabs-packaging.mjs'

const VERSION = '1.4.197-swaplabs.202609241530'

const goodEnv = () => ({ ORCA_LOCAL_BUILD_VERSION: VERSION })

const goodConfig = () => ({
  publish: { provider: 'github', owner: 'stablyai', repo: 'orca', releaseType: 'draft' },
  extraMetadata: { version: VERSION },
  forceCodeSigning: false
})

const problems = (overrides = {}) =>
  collectSwaplabsPackagingProblems({
    config: overrides.config ?? goodConfig(),
    env: { ...goodEnv(), ...overrides.env },
    platform: overrides.platform ?? 'linux'
  })

describe('collectSwaplabsPackagingProblems', () => {
  it('accepts the identity the fork workflow sets', () => {
    expect(problems()).toEqual([])
    expect(problems({ platform: 'darwin' })).toEqual([])
  })

  it('requires the stamped version to reach extraMetadata', () => {
    expect(problems({ env: { ORCA_LOCAL_BUILD_VERSION: undefined } })).toEqual([
      expect.stringContaining('ORCA_LOCAL_BUILD_VERSION is unset')
    ])
    expect(problems({ env: { ORCA_LOCAL_BUILD_VERSION: '1.4.197' } })).toEqual([
      expect.stringContaining('not a SwapLabs build version'),
      expect.stringContaining('extraMetadata.version')
    ])
    // A stamped prefix is not enough: the whole version must be semver the updater installs.
    expect(
      problems({
        env: { ORCA_LOCAL_BUILD_VERSION: '1.4.197-swaplabs.202609241530.resume.1+extra' }
      })
    ).toEqual([
      expect.stringContaining('not a SwapLabs build version'),
      expect.stringContaining('extraMetadata.version')
    ])
    // The marker only counts where the app looks for it: directly after the base or its rc.N.
    expect(
      problems({ env: { ORCA_LOCAL_BUILD_VERSION: '1.4.197-beta.1.swaplabs.202609241530' } })
    ).toEqual([
      expect.stringContaining('not a SwapLabs build version'),
      expect.stringContaining('extraMetadata.version')
    ])
    const config = { ...goodConfig(), extraMetadata: { version: '1.4.197' } }
    expect(problems({ config })).toEqual([expect.stringContaining('ORCA_MAC_* or ORCA_WIN_*')])
  })

  it('keeps fork builds silent in telemetry and ad-hoc on macOS', () => {
    expect(problems({ env: { ORCA_BUILD_IDENTITY: 'stable' } })).toEqual([
      expect.stringContaining('ORCA_BUILD_IDENTITY')
    ])
    expect(problems({ platform: 'darwin', env: { ORCA_MAC_RELEASE: '1' } })).toEqual([
      expect.stringContaining('ad-hoc')
    ])
    expect(problems({ platform: 'darwin', env: { CSC_LINK: 'base64' } })).toEqual([
      expect.stringContaining('CSC_LINK')
    ])
  })

  // The signed path: only the fork's own identity, and only from the temporary
  // keychain the workflow imports it into.
  it('accepts the SwapLabs identity from a keychain and refuses any other CSC_NAME', () => {
    const signed = { CSC_NAME: 'SwapLabs Orca', CSC_KEYCHAIN: '/tmp/swaplabs.keychain-db' }
    expect(problems({ platform: 'darwin', env: signed })).toEqual([])
    expect(problems({ platform: 'darwin', env: { CSC_NAME: 'SwapLabs Orca' } })).toEqual([
      expect.stringContaining('CSC_KEYCHAIN is unset')
    ])
    expect(
      problems({ platform: 'darwin', env: { ...signed, CSC_NAME: 'Developer ID Application: X' } })
    ).toEqual([expect.stringContaining('CSC_NAME is "Developer ID Application: X"')])
    expect(problems({ platform: 'darwin', env: { ...signed, CSC_NAME: '' } })).toEqual([
      expect.stringContaining('CSC_NAME is ""')
    ])
    // Linux legs never sign; a stray CSC_NAME there is not their problem.
    expect(problems({ platform: 'linux', env: { CSC_NAME: 'anything' } })).toEqual([])
  })

  it('checks the compiled-in update public key before the build starts', () => {
    const publicKey = Buffer.alloc(32, 7).toString('base64')
    expect(problems({ env: { ORCA_SWAPLABS_UPDATE_PUBLIC_KEY: publicKey } })).toEqual([])
    expect(problems({ env: { ORCA_SWAPLABS_UPDATE_PUBLIC_KEY: '' } })).toEqual([])
    expect(problems({ env: { ORCA_SWAPLABS_UPDATE_PUBLIC_KEY: 'not-a-key' } })).toEqual([
      expect.stringContaining('ORCA_SWAPLABS_UPDATE_PUBLIC_KEY is unusable')
    ])
  })
})

describe('collectPackagedAppProblems', () => {
  const appUpdate = { provider: 'github', owner: 'SwapLabsInc', repo: 'orca' }
  const packaged = (overrides = {}) =>
    collectPackagedAppProblems({
      appUpdate,
      packageJson: { version: VERSION },
      expectedVersion: VERSION,
      ...overrides
    })

  it('accepts an app stamped with the fork version and pointed at the fork', () => {
    expect(packaged()).toEqual([])
  })

  // The version is the only thing that makes an installed app update from the fork.
  it.each([
    ['1.4.197'],
    ['1.4.197-rc.1'],
    ['1.4.197-swaplabs.resume.1'],
    ['1.4.197-beta.1.swaplabs.202609241530'],
    [undefined]
  ])('refuses an app packaged as %s', (version) => {
    expect(packaged({ packageJson: { version } })).toEqual([
      expect.stringContaining('would update from upstream')
    ])
  })

  it('refuses a stamp other than the one the workflow computed', () => {
    expect(packaged({ packageJson: { version: '1.4.197-swaplabs.202609241531' } })).toEqual([
      expect.stringContaining('the workflow computed')
    ])
  })

  it('refuses an app whose app-update.yml still names upstream', () => {
    expect(packaged({ appUpdate: { ...appUpdate, owner: 'stablyai' } })).toEqual([
      expect.stringContaining('stablyai/orca')
    ])
    expect(packaged({ appUpdate: undefined })).toEqual([expect.stringContaining('app-update.yml')])
  })
})
