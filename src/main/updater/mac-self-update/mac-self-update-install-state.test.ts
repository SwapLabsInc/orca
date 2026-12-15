import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  pruneMacSelfUpdateWorkDirs,
  readMacSelfUpdateInstallState,
  writeMacSelfUpdateInstallState,
  type MacSelfUpdateInstallState
} from './mac-self-update-install-state'
import { resolveMacSelfUpdatePaths } from './mac-self-update-paths'

const STATE: MacSelfUpdateInstallState = {
  schemaVersion: 1,
  phase: 'install-requested',
  fromVersion: '1.4.197-swaplabs.202609241530',
  targetVersion: '1.4.197-swaplabs.202609251200',
  stagedAppPath: '/Applications/.Orca-update-staging/Orca.app',
  requestedAt: '2026-09-25T12:00:00.000Z'
}

describe('mac self-update install state', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'orca-mac-self-update-state-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('round-trips through disk and reads anything but the known shape as no request', () => {
    const path = join(dir, 'nested', 'install-state.json')
    writeMacSelfUpdateInstallState(path, STATE)
    expect(readMacSelfUpdateInstallState(path)).toEqual(STATE)

    for (const unknown of [
      '{not json',
      JSON.stringify({ ...STATE, schemaVersion: 2 }),
      JSON.stringify({ ...STATE, phase: 'done' }),
      JSON.stringify({ ...STATE, stagedAppPath: 7 })
    ]) {
      writeFileSync(path, unknown)
      expect(readMacSelfUpdateInstallState(path)).toBeNull()
    }
    expect(readMacSelfUpdateInstallState(join(dir, 'missing.json'))).toBeNull()
  })

  // Why: this runs on every launch, and the rollback is the only copy of the previous build.
  it('prunes leftover downloads and staging without touching the rollback bundle', () => {
    const paths = resolveMacSelfUpdatePaths({
      executablePath: join(dir, 'Applications', 'Orca.app', 'Contents', 'MacOS', 'Orca'),
      userDataPath: join(dir, 'userData')
    })
    mkdirSync(join(paths.stagingDir, 'Orca.app'), { recursive: true })
    mkdirSync(paths.downloadsDir, { recursive: true })
    mkdirSync(paths.rollbackAppPath, { recursive: true })

    pruneMacSelfUpdateWorkDirs(paths)

    expect(existsSync(paths.stagingDir)).toBe(false)
    expect(existsSync(paths.downloadsDir)).toBe(false)
    expect(existsSync(paths.rollbackAppPath)).toBe(true)
  })
})
