import { requiresManualDevChannelInstall, type ReleaseChannel } from './release-channel'
import { getReleaseSourceOrPrimary, type ReleaseSourceId } from './release-sources'

/**
 * Whether a jump has to go through a downloaded installer rather than the
 * in-app updater. macOS and Windows refuse every cross-source jump: Squirrel.Mac
 * only installs a bundle carrying the running app's code signature, and on
 * Windows electron-updater Authenticode-verifies each installer against the
 * publisherName baked into the installed app — and each source signs (or ad-hoc
 * signs) with its own identity. Windows also keeps the dev-channel signing rule
 * above. Linux never needs one; deb/rpm are refused later as externally managed.
 * A null running source (unparseable version) counts as a different one, which
 * sends the user to a download that works.
 */
export function requiresManualInstall(options: {
  platform: NodeJS.Platform
  running: { source: ReleaseSourceId | null; channel: ReleaseChannel | null }
  target: { source: ReleaseSourceId; channel: ReleaseChannel }
  /** LOCAL: Orca's own verified macOS installer is active, so a fork build can replace itself. */
  macSelfUpdate?: boolean
}): boolean {
  const { platform, running, target } = options
  if ((platform === 'darwin' || platform === 'win32') && running.source !== target.source) {
    return true
  }
  // LOCAL: a non-primary source's bundles are not Developer ID signed, so Squirrel.Mac refuses
  // them even from the same source; only the custom installer (D4, plan §13) can apply one.
  if (
    platform === 'darwin' &&
    !options.macSelfUpdate &&
    getReleaseSourceOrPrimary(target.source).prereleaseIdentifier !== null
  ) {
    return true
  }
  return requiresManualDevChannelInstall({
    platform,
    runningChannel: running.channel,
    targetChannel: target.channel
  })
}
