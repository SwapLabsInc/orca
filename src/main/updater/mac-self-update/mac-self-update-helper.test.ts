import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  MAC_SELF_UPDATE_HELPER_SHELL,
  buildMacSelfUpdateHelperArgs,
  type MacSelfUpdateHelperPlan
} from './mac-self-update-helper'

type Scenario = {
  dir: string
  plan: MacSelfUpdateHelperPlan
  relaunchLog: string
  /** Written by the `mv` on the helper's PATH if the app was still running when a bundle moved. */
  movedWhileRunning: string
  env: NodeJS.ProcessEnv
}

/**
 * A real swap over a temp tree: each "bundle" is a directory with a marker file, and the relaunch
 * program is a script that logs its argument and, when healthy, writes the health marker. The
 * names carry a space and parentheses, as an installed app's may.
 */
function createScenario(options: {
  healthy: boolean
  /** Shell lines the first relaunch runs: what the new build does while it is "running". */
  onFirstRelaunch?: string[]
  /** The app process; one that already exited when the caller has none to wait for. */
  appPid?: number
}): Scenario {
  const dir = mkdtempSync(join(tmpdir(), 'orca-mac-self-update-helper-'))
  const applications = join(dir, 'My Applications')
  const appPath = join(applications, 'Orca (SwapLabs).app')
  const stagedAppPath = join(applications, '.Orca (SwapLabs)-update-staging', 'Orca.app')
  const stateDir = join(dir, 'state')
  const binDir = join(stateDir, 'bin')
  for (const [bundle, build] of [
    [appPath, 'old build'],
    [stagedAppPath, 'new build']
  ]) {
    mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(bundle, 'Contents', 'MacOS', 'Orca'), build)
  }
  mkdirSync(binDir, { recursive: true })
  const appPid = options.appPid ?? spawnSync('true').pid
  const relaunchLog = join(stateDir, 'relaunch.log')
  const healthMarkerPath = join(stateDir, 'launch-healthy')
  const relaunchedOnce = join(stateDir, 'relaunched-once')
  const movedWhileRunning = join(stateDir, 'moved-while-running')
  const script = (name: string, lines: string[]): string => {
    const path = join(binDir, name)
    writeFileSync(path, ['#!/bin/sh', ...lines, ''].join('\n'))
    chmodSync(path, 0o755)
    return path
  }
  const relaunchProgram = script('relaunch', [
    `printf '%s\\n' "$1" >> "${relaunchLog}"`,
    options.healthy ? `printf 'ok\\n' > "${healthMarkerPath}"` : '',
    `if [ ! -e "${relaunchedOnce}" ]; then`,
    `  : > "${relaunchedOnce}"`,
    ...(options.onFirstRelaunch ?? []),
    'fi'
  ])
  script('mv', [`kill -0 ${appPid} 2>/dev/null && : > "${movedWhileRunning}"`, 'exec /bin/mv "$@"'])
  return {
    dir,
    relaunchLog,
    movedWhileRunning,
    env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` },
    plan: {
      appPid,
      appPath,
      stagedAppPath,
      rollbackAppPath: join(
        applications,
        '.Orca (SwapLabs)-update-rollback',
        'Orca (SwapLabs).app'
      ),
      healthMarkerPath,
      outcomePath: join(stateDir, 'helper-outcome'),
      executableRelativePath: 'Contents/MacOS/Orca',
      relaunchProgram,
      healthTimeoutSeconds: 1
    }
  }
}

function runHelper(scenario: Scenario): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(MAC_SELF_UPDATE_HELPER_SHELL, buildMacSelfUpdateHelperArgs(scenario.plan), {
      stdio: 'ignore',
      env: scenario.env
    })
    child.once('error', reject)
    child.once('close', resolve)
  })
}

const build = (appPath: string): string =>
  readFileSync(join(appPath, 'Contents', 'MacOS', 'Orca'), 'utf8')
const outcomeOf = (plan: MacSelfUpdateHelperPlan): string =>
  readFileSync(plan.outcomePath, 'utf8').trim()
const relaunches = (scenario: Scenario): string[] =>
  readFileSync(scenario.relaunchLog, 'utf8').split('\n').filter(Boolean)

const scenarios: Scenario[] = []
function scenarioOf(options: Parameters<typeof createScenario>[0]): Scenario {
  const scenario = createScenario(options)
  scenarios.push(scenario)
  return scenario
}

afterEach(() => {
  for (const scenario of scenarios.splice(0)) {
    rmSync(scenario.dir, { recursive: true, force: true })
  }
})

// The helper is POSIX sh and runs only on macOS; a read-only directory does not stop root.
const itPosix = process.platform === 'win32' ? it.skip : it
const itUnprivileged = process.platform === 'win32' || process.getuid?.() === 0 ? it.skip : it

itPosix(
  'swaps the bundles only after the app has exited, and keeps the old one as the rollback',
  async () => {
    const app = spawn('sleep', ['1'], { stdio: 'ignore' })
    const scenario = scenarioOf({ healthy: true, appPid: app.pid })

    expect(await runHelper(scenario)).toBe(0)

    expect(existsSync(scenario.movedWhileRunning)).toBe(false)
    expect(outcomeOf(scenario.plan)).toBe('healthy')
    expect(build(scenario.plan.appPath)).toBe('new build')
    expect(build(scenario.plan.rollbackAppPath)).toBe('old build')
    expect(relaunches(scenario)).toEqual([scenario.plan.appPath])
  }
)

itPosix(
  'restores and relaunches the previous build when the new one never reports healthy',
  async () => {
    const scenario = scenarioOf({ healthy: false })

    expect(await runHelper(scenario)).toBe(1)

    expect(outcomeOf(scenario.plan)).toBe('rolled-back')
    expect(build(scenario.plan.appPath)).toBe('old build')
    expect(build(scenario.plan.stagedAppPath)).toBe('new build')
    expect(relaunches(scenario)).toEqual([scenario.plan.appPath, scenario.plan.appPath])
  }
)

// Why: `mv` onto a directory that survived `rm -rf` moves the app inside it, so the rollback
// would hold a bundle nested in the leftovers and restoring it would leave no runnable Orca.
itUnprivileged('leaves the app in place when the previous rollback cannot be removed', async () => {
  const scenario = scenarioOf({ healthy: true })
  const leftover = join(scenario.plan.rollbackAppPath, 'Contents')
  mkdirSync(leftover, { recursive: true })
  writeFileSync(join(leftover, 'Info.plist'), 'older build')
  chmodSync(leftover, 0o555)
  try {
    expect(await runHelper(scenario)).toBe(1)
  } finally {
    chmodSync(leftover, 0o755)
  }

  expect(outcomeOf(scenario.plan)).toBe('rollback-dir-failed')
  expect(build(scenario.plan.appPath)).toBe('old build')
  expect(existsSync(join(scenario.plan.rollbackAppPath, 'Orca (SwapLabs).app'))).toBe(false)
  expect(relaunches(scenario)).toEqual([scenario.plan.appPath])
})

itUnprivileged(
  'puts the previous build back when the staged one cannot be moved into place',
  async () => {
    const scenario = scenarioOf({ healthy: true })
    const stagingDir = join(scenario.plan.stagedAppPath, '..')
    chmodSync(stagingDir, 0o555)
    try {
      expect(await runHelper(scenario)).toBe(1)
    } finally {
      chmodSync(stagingDir, 0o755)
    }

    expect(outcomeOf(scenario.plan)).toBe('rename-staged-failed')
    expect(build(scenario.plan.appPath)).toBe('old build')
    expect(existsSync(scenario.plan.rollbackAppPath)).toBe(false)
    expect(relaunches(scenario)).toEqual([scenario.plan.appPath])
  }
)

// Why: restoring onto an app folder the unhealthy build still occupies would nest the good
// bundle inside the bad one.
itUnprivileged(
  'keeps the previous build whole in the rollback folder when the unhealthy one cannot be moved aside',
  async () => {
    const scenario = scenarioOf({
      healthy: false,
      onFirstRelaunch: [`chmod 555 "$(dirname "$1")/.Orca (SwapLabs)-update-staging"`]
    })
    try {
      expect(await runHelper(scenario)).toBe(1)
    } finally {
      chmodSync(join(scenario.plan.stagedAppPath, '..'), 0o755)
    }

    expect(outcomeOf(scenario.plan)).toBe('rollback-blocked')
    expect(build(scenario.plan.rollbackAppPath)).toBe('old build')
    expect(build(scenario.plan.appPath)).toBe('new build')
    expect(existsSync(join(scenario.plan.appPath, 'Orca (SwapLabs).app'))).toBe(false)
  }
)
