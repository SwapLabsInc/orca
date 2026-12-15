/* SwapLabs #25: the launcher's side of draining a stale-bundle daemon (daemon-drain.ts), kept out
   of daemon-out-of-process-launcher.ts so upstream's launcher stays within max-lines. */
import { formatDaemonSocketIdentity } from '../endpoint/publication/daemon-endpoint-ownership'
import { readVerifiedDaemonPid } from '../endpoint/identity/daemon-pid-identity'
import { PROTOCOL_VERSION } from '../protocol/daemon-protocol-version'
import {
  isDaemonDrainEnabledForLaunch,
  prepareDaemonDrain,
  recoverUncommittedDaemonDrains,
  type DaemonDrainHandOver
} from './daemon-drain'
import { abandonUnfinishedDrain } from './daemon-drain-abandon'
import type { DrainStaleDaemon } from './daemon-drain-preflight'
import { launchDaemonChild } from './daemon-launched-child'
import type { DaemonEntryFileName } from './daemon-launch-paths'
import { prepareDaemonReplacement } from './daemon-replacement-preflight'

export type DaemonDrainLaunch = {
  /** prepareDaemonReplacement, offered the drain when this launch may drain. */
  prepareReplacement: typeof prepareDaemonReplacement
  /**
   * launchDaemonChild, handing a drained incumbent's endpoint over to the fresh daemon. A daemon
   * staged on another socket (upstream's live handover) launches as upstream's does.
   */
  launchChild: typeof launchDaemonChild
  /** Takes back a hand-over the fresh daemon never completed; run before adopting the endpoint. */
  abandon: () => void
}

type DaemonDrainLaunches = {
  /** Call first in every launch, before anything reads the incumbent's PID record. */
  begin: (
    runtimeDir: string,
    socketPath: string,
    tokenPath: string,
    pidPath: string
  ) => DaemonDrainLaunch
}

export function createDaemonDrainLaunches(
  macosLoginSessionWatch: boolean,
  /** The launcher's daemon entry; the terminal daemon's when omitted. */
  entryFileName?: DaemonEntryFileName
): DaemonDrainLaunches {
  // Why the first launch only: that is the one daemon init follows with discovery of drained
  // daemons (createLegacyDaemonAdapters). A respawn keeps its router, which would never learn of a
  // daemon drained under it, stranding every session left there.
  // Why never the relay daemon: nothing discovers a drained one, on any launch.
  let drainOnThisLaunch =
    entryFileName !== 'daemon-relay-entry.js' &&
    isDaemonDrainEnabledForLaunch(macosLoginSessionWatch)
  return {
    begin: (runtimeDir, socketPath, tokenPath, pidPath) => {
      const drainAllowed = drainOnThisLaunch
      drainOnThisLaunch = false
      // Whether or not draining is on now: a drain a killed launch left half done is undone first,
      // before the adoption and the preflight read the incumbent's PID record.
      if (recoverUncommittedDaemonDrains(runtimeDir, socketPath, pidPath, PROTOCOL_VERSION) > 0) {
        console.warn('[daemon] Undid a drain an interrupted launch left unfinished')
      }
      let handOver: DaemonDrainHandOver | null = null
      const abandon = (): void => {
        abandonUnfinishedDrain(handOver, socketPath, pidPath)
        handOver = null
      }
      const drainStaleDaemon: DrainStaleDaemon = async (expectedPid) => {
        const owner = await readVerifiedDaemonPid(runtimeDir, socketPath, tokenPath)
        const incumbent = expectedPid === undefined || owner?.pid === expectedPid ? owner : null
        handOver = incumbent
          ? await prepareDaemonDrain({
              runtimeDir,
              socketPath,
              tokenPath,
              pidPath,
              protocolVersion: PROTOCOL_VERSION,
              pid: incumbent.pid,
              launchNonce: incumbent.launchNonce
            })
          : null
        return handOver !== null
      }
      return {
        prepareReplacement: (options) =>
          prepareDaemonReplacement({ ...options, ...(drainAllowed ? { drainStaleDaemon } : {}) }),
        launchChild: async (options) => {
          if (options.socketPath !== socketPath) {
            return launchDaemonChild(options)
          }
          const endpoint = handOver ? formatDaemonSocketIdentity(handOver.incumbent) : null
          try {
            return await launchDaemonChild({
              ...options,
              ...(endpoint ? { handedOverEndpoint: endpoint } : {})
            })
          } catch (error) {
            // Why here: an 'occupied' launch adopts the endpoint's winner next, and the incumbent
            // that never lost its name must have its PID record back to be adopted like any other.
            abandon()
            throw error
          }
        },
        abandon
      }
    }
  }
}
