import { describe, expect, it } from 'vitest'
import {
  collectPackagedAppProblems,
  collectSwaplabsPackagingProblems
} from './verify-swaplabs-packaging.mjs'

// LOCAL: an app is a fork build, and updates only from the fork, because of the version packaged
// into it. Each case is a build that would otherwise ship and quietly follow upstream.

const VERSION = '1.4.197-swaplabs.202609241530'

describe('the fork packaging check, before the build', () => {
  const problems = (env, extraMetadataVersion = VERSION) =>
    collectSwaplabsPackagingProblems({
      config: { extraMetadata: { version: extraMetadataVersion }, forceCodeSigning: false },
      env,
      platform: 'linux'
    })

  it('passes the stamped version when electron-builder packages that version', () => {
    expect(problems({ ORCA_LOCAL_BUILD_VERSION: VERSION })).toEqual([])
  })

  it.each([
    ['no version', {}, VERSION],
    ['the bare upstream version', { ORCA_LOCAL_BUILD_VERSION: '1.4.197' }, '1.4.197'],
    [
      'a stamp the app does not read as a fork build',
      { ORCA_LOCAL_BUILD_VERSION: '1.4.197-beta.1.swaplabs.202609241530' },
      '1.4.197-beta.1.swaplabs.202609241530'
    ],
    // A stray ORCA_MAC_* or ORCA_WIN_* switch makes electron-builder package package.json's version.
    [
      'a version electron-builder will not package',
      { ORCA_LOCAL_BUILD_VERSION: VERSION },
      '1.4.197'
    ],
    [
      'an update key the app cannot use',
      { ORCA_LOCAL_BUILD_VERSION: VERSION, ORCA_SWAPLABS_UPDATE_PUBLIC_KEY: 'not-a-key' },
      VERSION
    ]
  ])('refuses %s', (_label, env, packagedVersion) => {
    expect(problems(env, packagedVersion)).not.toEqual([])
  })
})

describe('the fork packaging check, on the packaged app', () => {
  const fork = { provider: 'github', owner: 'SwapLabsInc', repo: 'orca' }
  const problems = (packaged) =>
    collectPackagedAppProblems({
      appUpdate: packaged.appUpdate,
      packageJson: { version: packaged.version },
      expectedVersion: packaged.expectedVersion
    })

  it('passes an app stamped with the computed version and pointed at the fork', () => {
    expect(problems({ version: VERSION, appUpdate: fork, expectedVersion: VERSION })).toEqual([])
  })

  it.each([
    ['the bare upstream version', { version: '1.4.197', appUpdate: fork }],
    ['an unstamped fork version', { version: '1.4.197-swaplabs.resume.1', appUpdate: fork }],
    [
      'another stamp than the workflow computed',
      { version: '1.4.197-swaplabs.202609241531', appUpdate: fork, expectedVersion: VERSION }
    ],
    [
      'an update target that is still upstream',
      { version: VERSION, appUpdate: { ...fork, owner: 'stablyai' }, expectedVersion: VERSION }
    ],
    ['no update target', { version: VERSION, expectedVersion: VERSION }]
  ])('refuses %s', (_label, packaged) => {
    expect(problems(packaged)).not.toEqual([])
  })
})
