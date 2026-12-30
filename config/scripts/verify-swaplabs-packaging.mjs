#!/usr/bin/env node
// LOCAL: Why this exists: an app is a fork build, and updates only from SwapLabsInc/orca,
// because of the version packaged into it. A build that reaches users with the bare
// upstream version quietly follows stablyai/orca instead. So: load the config exactly as
// electron-builder will, under the same env the build steps get, and fail with a sentence
// someone can act on before a 20-minute build; then, with `--packaged <resources dir>`,
// read the version and update target back out of the packaged app.

import { readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  SWAPLABS_MAC_SIGN_IDENTITY,
  SWAPLABS_UPDATE_PUBLIC_KEY_ENV,
  parseSwaplabsUpdatePublicKey
} from './swaplabs-mac-update-manifest.mjs'
import {
  SWAPLABS_PRERELEASE_IDENTIFIER,
  isSwaplabsBuildVersion
} from './swaplabs-build-version.mjs'

/** Where every SwapLabs build publishes and updates from. */
export const SWAPLABS_RELEASE_REPO = { owner: 'SwapLabsInc', repo: 'orca' }

export function collectSwaplabsPackagingProblems({ config, env, platform = process.platform }) {
  const problems = []

  const version = env.ORCA_LOCAL_BUILD_VERSION
  if (!version) {
    problems.push(
      'ORCA_LOCAL_BUILD_VERSION is unset; the app would report the bare upstream version.'
    )
  } else {
    if (!isSwaplabsBuildVersion(version)) {
      problems.push(
        `ORCA_LOCAL_BUILD_VERSION "${version}" is not a SwapLabs build version (<base>-${SWAPLABS_PRERELEASE_IDENTIFIER}.<YYYYMMDDHHMM>[.<delta>]).`
      )
    }
    // Why: the dev-channel and mac-release switches suppress ORCA_LOCAL_BUILD_VERSION,
    // so a stray ORCA_MAC_*/ORCA_WIN_* export packages package.json's version.
    if (config.extraMetadata?.version !== version) {
      problems.push(
        `extraMetadata.version is "${config.extraMetadata?.version}" but the workflow computed "${version}"; an ORCA_MAC_* or ORCA_WIN_* switch is probably set.`
      )
    }
  }

  // Telemetry's transport gate accepts only 'stable' or 'rc'; unvetted fork
  // builds stay silent exactly like the dev channels.
  if (env.ORCA_BUILD_IDENTITY) {
    problems.push(
      `ORCA_BUILD_IDENTITY is "${env.ORCA_BUILD_IDENTITY}" but fork builds must leave it unset.`
    )
  }

  // The public key the app is compiled with must parse, or the packaged updater
  // refuses every manifest and nobody notices until a Mac tries to update.
  if (env[SWAPLABS_UPDATE_PUBLIC_KEY_ENV]) {
    try {
      parseSwaplabsUpdatePublicKey(env[SWAPLABS_UPDATE_PUBLIC_KEY_ENV])
    } catch (error) {
      problems.push(`${SWAPLABS_UPDATE_PUBLIC_KEY_ENV} is unusable: ${error.message}`)
    }
  }

  // macOS signs ad-hoc or with the fork's own certificate: no Developer ID, no
  // notarization, no forced signing, and never an Apple identity that happens
  // to sit in the runner's keychain.
  if (platform === 'darwin') {
    if (env.ORCA_MAC_RELEASE === '1' || config.forceCodeSigning) {
      problems.push(
        'macOS fork builds are ad-hoc or SwapLabs-signed; ORCA_MAC_RELEASE and forceCodeSigning must be off.'
      )
    }
    for (const secret of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_TEAM_ID']) {
      if (env[secret]) {
        problems.push(`${secret} is set; the fork build must not carry Apple signing credentials.`)
      }
    }
    if (env.CSC_NAME !== undefined && env.CSC_NAME !== SWAPLABS_MAC_SIGN_IDENTITY) {
      problems.push(
        `CSC_NAME is ${JSON.stringify(env.CSC_NAME)}; macOS fork builds sign with "${SWAPLABS_MAC_SIGN_IDENTITY}" or ad-hoc, nothing else.`
      )
    }
    if (env.CSC_NAME === SWAPLABS_MAC_SIGN_IDENTITY && !env.CSC_KEYCHAIN) {
      problems.push(
        'CSC_KEYCHAIN is unset; the SwapLabs identity lives in the temporary keychain the workflow imports it into.'
      )
    }
  }

  return problems
}

/** What the packaged app itself says: the version that makes it a fork build, and its default update target. */
export function collectPackagedAppProblems({ appUpdate, packageJson, expectedVersion }) {
  const problems = []
  const version = packageJson?.version
  if (!isSwaplabsBuildVersion(version)) {
    problems.push(
      `The packaged app's version is "${version}", which is not a SwapLabs build version (<base>-${SWAPLABS_PRERELEASE_IDENTIFIER}.<YYYYMMDDHHMM>[.<delta>]); it would update from upstream.`
    )
  } else if (expectedVersion && version !== expectedVersion) {
    problems.push(
      `The packaged app's version is "${version}" but the workflow computed "${expectedVersion}".`
    )
  }
  const { owner, repo } = SWAPLABS_RELEASE_REPO
  if (appUpdate?.provider !== 'github' || appUpdate.owner !== owner || appUpdate.repo !== repo) {
    problems.push(
      `app-update.yml names "${appUpdate?.owner}/${appUpdate?.repo}" but fork builds must carry ${owner}/${repo}; pass -c.publish.owner=${owner} to electron-builder.`
    )
  }
  return problems
}

function readPackagedApp(resourcesDir) {
  const nodia = join(resourcesDir, 'nodia', 'nodia.cjs')
  if (!statSync(nodia, { throwIfNoEntry: false })?.size) {
    fail([`Missing or empty Nodia resource: ${nodia}`])
  }
  // Orca runs Luxor through these. An older Nodia prints its usage instead, for every VM.
  const known = readFileSync(nodia, 'utf8')
  if (!['ORCA_NODIA_LAUNCH', 'settings.list'].every((name) => known.includes(name))) {
    fail(['The bundled Nodia is too old for this Orca: move its pin in swaplabs-build.yml.'])
  }
  const require = createRequire(import.meta.url)
  const { extractFile } = require('@electron/asar')
  return {
    appUpdate: require('yaml').parse(readFileSync(join(resourcesDir, 'app-update.yml'), 'utf8')),
    packageJson: JSON.parse(
      extractFile(join(resourcesDir, 'app.asar'), 'package.json').toString('utf8')
    )
  }
}

function fail(problems) {
  for (const problem of problems) {
    console.error(`::error::${problem}`)
  }
  process.exit(1)
}

function main() {
  const packagedAt = process.argv.indexOf('--packaged')
  if (packagedAt !== -1) {
    const packaged = readPackagedApp(resolve(process.argv[packagedAt + 1] ?? ''))
    const problems = collectPackagedAppProblems({
      ...packaged,
      expectedVersion: process.env.ORCA_LOCAL_BUILD_VERSION
    })
    if (problems.length > 0) {
      fail(problems)
    }
    console.log(
      `SwapLabs packaged app verified: ${packaged.appUpdate.owner}/${packaged.appUpdate.repo} @ ${packaged.packageJson.version}`
    )
    return
  }
  const require = createRequire(import.meta.url)
  const config = require(resolve(import.meta.dirname, '../electron-builder.config.cjs'))
  const problems = collectSwaplabsPackagingProblems({ config, env: process.env })
  if (problems.length > 0) {
    fail(problems)
  }
  console.log(`SwapLabs packaging verified: ${config.extraMetadata.version}`)
}

// Why the guard: the test imports the pure collector without running the CLI.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
