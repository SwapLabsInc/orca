/* SwapLabs #25: the replacement preflight's side of draining a stale-bundle daemon (daemon-drain.ts),
   kept out of daemon-replacement-preflight.ts so upstream's preflight stays within max-lines. */
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isDaemonStaleForCurrentBundle } from './daemon-bundle-staleness'

/**
 * Hands a stale-bundle daemon's endpoint over rather than preserving it (daemon-drain.ts); true
 * once its sessions are reachable elsewhere and a fresh daemon may publish. Absent when off.
 */
export type DrainStaleDaemon = (expectedPid?: number) => Promise<boolean>

/** What the fork adds to the replacement preflight's options; absent when draining is off. */
export type StaleDaemonDrain = { drainStaleDaemon?: DrainStaleDaemon }

type SeveredImageDrainOptions = {
  runtimeDir: string
  socketPath: string
  tokenPath: string
  releaseAdoptionClient: () => void
} & StaleDaemonDrain

/** For a daemon whose AppImage files are gone but that owns live sessions; true once drained. */
export async function drainSeveredImageDaemon(options: SeveredImageDrainOptions): Promise<boolean> {
  const { runtimeDir, socketPath, tokenPath, releaseAdoptionClient, drainStaleDaemon } = options
  if (
    !drainStaleDaemon ||
    !getAppEnvironment().isPackaged() ||
    !(await isDaemonStaleForCurrentBundle(
      runtimeDir,
      socketPath,
      tokenPath,
      getAppEnvironment().getVersion()
    )) ||
    !(await drainStaleDaemon())
  ) {
    return false
  }
  releaseAdoptionClient()
  console.warn(
    '[daemon] Draining daemon whose AppImage files are gone: its live sessions stay on it, and new terminals start on a fresh daemon'
  )
  return true
}

/**
 * For a stale-bundle daemon neither idle cleanup nor the live handover retired; true once drained.
 * `incumbentPid`: a failed handover can leave its staged daemon on the endpoint, which must stay.
 */
export async function drainStaleBundle(
  { drainStaleDaemon }: StaleDaemonDrain,
  incumbentPid: number | undefined
): Promise<boolean> {
  if (!drainStaleDaemon || !(await drainStaleDaemon(incumbentPid))) {
    return false
  }
  console.warn(
    '[daemon] Draining daemon launched before the current app bundle was installed: its live sessions stay on it, and new terminals start on a fresh daemon'
  )
  return true
}
