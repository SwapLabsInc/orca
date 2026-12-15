import { isValidAppVersion } from '../../app-lifecycle/identity/app-version'
import { REMOTE_SERVER_UPDATE_CAPABILITY } from '../host-catalog/remote-server-update'
import { readRemoteServerUpdateSupport } from '../host-catalog/remote-server-update-help-url'
import { shareReleaseSource } from '../../updater/release-sources'
import {
  getOrcadSshDeployment,
  type PublicKnownRuntimeEnvironment
} from '../host-catalog/runtime-environments'
import type { RuntimeStatus } from '../session-graph/runtime-session-contracts'
import type { UpdateCheckOptions } from '../../updater/update-status-types'
import {
  DEFAULT_REMOTE_SERVER_UPDATE_TIMING,
  describeRemoteServerUpdateError,
  type RemoteServerUpdateEntry,
  type RemoteServerUpdateRunOptions,
  type RemoteServerUpdateTiming,
  type RemoteServerUpdateTransport
} from './remote-server-update-entry'
import {
  downloadRemoteServerUpdate,
  installRemoteServerUpdate
} from './remote-server-update-stages'
import {
  getRemoteServerNewerThanClientVersion,
  isRemoteServerOlderThanClientVersion
} from './remote-server-version-skew'
import {
  pollRemoteServerUpdater,
  RemoteServerUpdaterStatusError
} from './remote-server-updater-polling'

export type {
  RemoteServerUpdateEntry,
  RemoteServerUpdatePhase,
  RemoteServerUpdateRunOptions,
  RemoteServerUpdateTiming,
  RemoteServerUpdateTransport
} from './remote-server-update-entry'
export { DEFAULT_REMOTE_SERVER_UPDATE_TIMING } from './remote-server-update-entry'

export function checkingRemoteServerUpdateEntry(
  environment: PublicKnownRuntimeEnvironment
): RemoteServerUpdateEntry {
  return {
    environmentId: environment.id,
    name: environment.name,
    phase: 'checking',
    currentVersion: null,
    targetVersion: null,
    progress: null,
    runtimeId: null,
    liveTabCount: 0,
    liveLeafCount: 0,
    support: null,
    error: null,
    managedOverSsh: Boolean(getOrcadSshDeployment(environment))
  }
}

export async function inspectRemoteServerUpdate(
  environment: PublicKnownRuntimeEnvironment,
  clientVersion: string,
  transport: RemoteServerUpdateTransport,
  checkOptions?: UpdateCheckOptions,
  timing: RemoteServerUpdateTiming = DEFAULT_REMOTE_SERVER_UPDATE_TIMING
): Promise<RemoteServerUpdateEntry> {
  const base = checkingRemoteServerUpdateEntry(environment)
  let status: RuntimeStatus
  try {
    status = await transport.getRuntimeStatus(environment.id, 10_000)
  } catch (error) {
    return {
      ...base,
      phase: 'offline',
      error: error instanceof Error ? error.message : String(error)
    }
  }

  const currentVersion = status.appVersion?.trim() || null
  const supportsRemoteUpdate = status.capabilities?.includes(REMOTE_SERVER_UPDATE_CAPABILITY)
  const support = readRemoteServerUpdateSupport(status.remoteUpdateSupport)
  // Why: versions only order within one release source, so a fork build is never called
  // "outdated" against upstream's semver, and an unknown source keeps the host manual.
  const sameReleaseSource = shareReleaseSource(status.releaseSource, currentVersion, clientVersion)
  const versionsValid =
    currentVersion !== null && isValidAppVersion(currentVersion) && isValidAppVersion(clientVersion)
  const versionComparable = versionsValid && sameReleaseSource
  const outdated =
    versionComparable && isRemoteServerOlderThanClientVersion(currentVersion, clientVersion)
  // A newer server is not heading to this app's version; offering it would read as a downgrade.
  const comparedTarget =
    getRemoteServerNewerThanClientVersion({ currentVersion, clientVersion }) === null
      ? clientVersion
      : currentVersion
  const statusFields = {
    currentVersion,
    clientVersion,
    runtimeId: status.runtimeId,
    liveTabCount: status.liveTabCount,
    liveLeafCount: status.liveLeafCount,
    support,
    isLinuxOrcad:
      status.hostPlatform === 'linux' && support?.installMode === 'unsupported-headless-serve'
  }

  if (!supportsRemoteUpdate || !support?.automatic) {
    return {
      ...base,
      ...statusFields,
      phase: versionComparable && !outdated ? 'current' : 'manual',
      targetVersion: versionComparable ? comparedTarget : null
    }
  }

  if (checkOptions) {
    try {
      const first = await transport.check(environment.id, checkOptions)
      if (first.status.state === 'error') {
        throw new RemoteServerUpdaterStatusError(first.status)
      }
      const checked =
        first.status.state === 'checking'
          ? await pollRemoteServerUpdater(
              environment.id,
              transport,
              timing,
              (snapshot) => snapshot.status.state !== 'checking',
              () => undefined
            )
          : first
      if (
        checked.status.state === 'available' ||
        checked.status.state === 'downloading' ||
        checked.status.state === 'downloaded'
      ) {
        return {
          ...base,
          ...statusFields,
          phase: 'available',
          targetVersion: checked.status.version
        }
      }
      return {
        ...base,
        ...statusFields,
        phase: 'current',
        targetVersion: currentVersion
      }
    } catch (error) {
      return {
        ...base,
        ...statusFields,
        phase: 'failed',
        targetVersion: null,
        error: describeRemoteServerUpdateError(transport, error)
      }
    }
  }

  // Why: without asking the host, the only offer the client can make is its own version,
  // which means nothing across sources — a fork server is updated from its own releases.
  return {
    ...base,
    ...statusFields,
    phase: !sameReleaseSource ? 'manual' : versionComparable && !outdated ? 'current' : 'available',
    targetVersion: sameReleaseSource ? comparedTarget : null
  }
}

export async function runRemoteServerUpdate(
  entry: RemoteServerUpdateEntry,
  transport: RemoteServerUpdateTransport,
  onProgress: (entry: RemoteServerUpdateEntry) => void,
  options: RemoteServerUpdateRunOptions = {}
): Promise<RemoteServerUpdateEntry> {
  const downloaded = await downloadRemoteServerUpdate(entry, transport, onProgress, options)
  if (downloaded.phase !== 'downloaded') {
    return downloaded
  }
  return installRemoteServerUpdate(downloaded, transport, onProgress, options)
}
