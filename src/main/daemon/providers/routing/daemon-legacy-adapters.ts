import { readdir, unlink } from 'node:fs/promises'
import { hasErrorCode } from '../../endpoint/identity/daemon-process-inspection'
import { shortDaemonSocketDir } from '../../endpoint/publication/daemon-socket-endpoint-path'
import {
  getDaemonHistoryDir as getHistoryDir,
  probeDaemonSocket as probeSocket
} from '../../launch/daemon-launch-paths'
import { legacyDaemonMayStillRun } from '../../launch/daemon-legacy-process-liveness'
import { DaemonPtyAdapter } from '../adapter/daemon-pty-adapter'
import {
  getDaemonPidPath,
  getDaemonSocketPath,
  getDaemonTokenPath
} from '../../launch/daemon-spawner'
import {
  listDaemonDrainSlots,
  readDaemonDrainSlotIdentity,
  removeDeadDaemonDrainSlot
} from '../../launch/daemon-drain'
import { readDaemonEndpointEntryIdentity } from '../../endpoint/publication/daemon-endpoint-ownership'
import {
  PREVIOUS_DAEMON_PROTOCOL_VERSIONS,
  PROTOCOL_VERSION,
  RUST_PTY_HANDOVER_PROTOCOL_VERSION
} from '../../protocol/daemon-protocol-version'
import { tryCrossProtocolDaemonHandover } from '../../launch/daemon-live-handover'

export type DiscoveredLegacyDaemonEndpoint = {
  protocolVersion: number
  socketPath: string
  tokenPath: string
  pidPath: string
}

async function readPresentArtifactNames(
  runtimeDir: string
): Promise<Set<string> | null | 'missing'> {
  if (process.platform === 'win32') {
    return null
  }
  let runtimeEntries: string[]
  try {
    runtimeEntries = await readdir(runtimeDir)
  } catch (error) {
    return hasErrorCode(error, 'ENOENT') ? 'missing' : null
  }
  const names = new Set(runtimeEntries)
  const uid = process.getuid?.()
  if (uid !== undefined) {
    try {
      for (const entry of await readdir(shortDaemonSocketDir(runtimeDir, uid))) {
        names.add(entry)
      }
    } catch (error) {
      if (!hasErrorCode(error, 'ENOENT')) {
        return null
      }
    }
  }
  return names
}

function hasGenerationArtifact(names: ReadonlySet<string>, protocolVersion: number): boolean {
  const prefix = `daemon-v${protocolVersion}.`
  return names.has(`${prefix}sock`) || names.has(`${prefix}pid`) || names.has(`${prefix}token`)
}

/** Discovers reachable daemon versions (current + legacy) and whether any unreachable generation may still run. */
export async function discoverRelayDaemonVersions(
  runtimeDir: string,
  skipVersions: ReadonlySet<number>,
  currentVersion: number,
  probeCurrent: (socketPath: string) => Promise<boolean>
): Promise<{ versions: number[]; unreachable: boolean }> {
  const versions: number[] = []
  let unreachable = false
  if (!skipVersions.has(currentVersion)) {
    if (await probeCurrent(getDaemonSocketPath(runtimeDir, currentVersion))) {
      versions.push(currentVersion)
    } else if (await legacyDaemonMayStillRun(runtimeDir, currentVersion)) {
      unreachable = true
    }
  }
  const legacy = await discoverLegacyDaemonEndpoints(runtimeDir, {
    skipVersions,
    onUnreachable: () => {
      unreachable = true
    }
  })
  return { versions: [...versions, ...legacy.map((e) => e.protocolVersion)], unreachable }
}

/**
 * Discovers live older-protocol daemon endpoints in `runtimeDir` without spawning.
 * Removes stale pid/token files only when the endpoint is unreachable and the process is proven gone.
 */
export async function discoverLegacyDaemonEndpoints(
  runtimeDir: string,
  options?: {
    skipVersions?: ReadonlySet<number>
    onUnreachable?: (protocolVersion: number) => void
  }
): Promise<DiscoveredLegacyDaemonEndpoint[]> {
  const presentNames = await readPresentArtifactNames(runtimeDir)
  if (presentNames === 'missing') {
    return []
  }
  const endpoints: DiscoveredLegacyDaemonEndpoint[] = []
  for (const protocolVersion of PREVIOUS_DAEMON_PROTOCOL_VERSIONS) {
    if (options?.skipVersions?.has(protocolVersion)) {
      continue
    }
    if (presentNames !== null && !hasGenerationArtifact(presentNames, protocolVersion)) {
      continue
    }
    const socketPath = getDaemonSocketPath(runtimeDir, protocolVersion)
    const tokenPath = getDaemonTokenPath(runtimeDir, protocolVersion)
    const pidPath = getDaemonPidPath(runtimeDir, protocolVersion)
    if (!(await probeSocket(socketPath))) {
      // Keep records when the PID probe succeeds: a transient socket failure must not orphan live sessions.
      // Keep unreadable ones too: they are exit proof's only sign that this generation may still run.
      if (await legacyDaemonMayStillRun(runtimeDir, protocolVersion)) {
        options?.onUnreachable?.(protocolVersion)
      } else {
        for (const stalePath of [pidPath, tokenPath]) {
          try {
            await unlink(stalePath)
          } catch {
            // Stale-record cleanup must not block discovery.
          }
        }
      }
      continue
    }
    endpoints.push({ protocolVersion, socketPath, tokenPath, pidPath })
  }
  return endpoints
}

// Isolated runtimes must keep discovery history outside app userData.
export async function createLegacyDaemonAdapters(
  runtimeDir: string,
  historyPath = getHistoryDir(),
  currentEndpoint?: { socketPath: string; tokenPath: string; protocolVersion: number }
): Promise<DaemonPtyAdapter[]> {
  const endpoints = await discoverLegacyDaemonEndpoints(runtimeDir)
  const remaining: DiscoveredLegacyDaemonEndpoint[] = []
  for (const endpoint of endpoints) {
    if (
      currentEndpoint &&
      endpoint.protocolVersion >= RUST_PTY_HANDOVER_PROTOCOL_VERSION &&
      (await tryCrossProtocolDaemonHandover({ legacy: endpoint, current: currentEndpoint }))
    ) {
      continue
    }
    remaining.push(endpoint)
  }
  // Preserve old-protocol sessions without respawning into new code and environment semantics.
  // Cleanup history so a later protocol reusing the session ID cannot restore stale scrollback.
  const adapters = remaining.map(
    ({ socketPath, tokenPath, pidPath, protocolVersion }) =>
      new DaemonPtyAdapter({
        socketPath,
        tokenPath,
        pidPath,
        profileScope: runtimeDir,
        runtimeDir,
        protocolVersion,
        historyPath
      })
  )
  return [...adapters, ...(await createDrainedDaemonAdapters(runtimeDir, historyPath))]
}

/**
 * Daemons drained for a newer bundle keep their live sessions until those end; like legacy ones
 * they never respawn. A slot whose daemon is proven gone is removed; one that cannot be classified
 * is left for the next launch, never dropped.
 */
async function createDrainedDaemonAdapters(
  runtimeDir: string,
  historyPath: string
): Promise<DaemonPtyAdapter[]> {
  const adapters: DaemonPtyAdapter[] = []
  // Why by inode: a name aliasing one already registered (the current endpoint, after a drain a
  // killed launch never finished, or another slot) is the same daemon, and registering it twice
  // would report every session twice and leave its owner unresolvable.
  const seen = [readDaemonEndpointEntryIdentity(getDaemonSocketPath(runtimeDir))]
  for (const slot of listDaemonDrainSlots(runtimeDir)) {
    const identity = readDaemonDrainSlotIdentity(slot)
    if (
      identity &&
      seen.some((other) => other?.dev === identity.dev && other.ino === identity.ino)
    ) {
      continue
    }
    const speaksProtocol =
      slot.protocolVersion === PROTOCOL_VERSION ||
      PREVIOUS_DAEMON_PROTOCOL_VERSIONS.some((version) => version === slot.protocolVersion)
    if (!speaksProtocol || !(await probeSocket(slot.socketPath))) {
      await removeDeadDaemonDrainSlot(slot)
      continue
    }
    adapters.push(
      new DaemonPtyAdapter({
        socketPath: slot.socketPath,
        tokenPath: slot.tokenPath,
        pidPath: slot.pidPath,
        profileScope: runtimeDir,
        runtimeDir,
        protocolVersion: slot.protocolVersion,
        historyPath,
        draining: true
      })
    )
    seen.push(identity)
  }
  return adapters
}
