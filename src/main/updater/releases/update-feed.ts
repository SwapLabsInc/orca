import { loadElectronAutoUpdater } from '../electron-updater-loader'
import { createMacSelfUpdateEngineIfSupported } from '../mac-self-update/mac-self-update-activation'
import type { UpdateEngine } from '../update-engine'
import type { LocalBuildFeed } from '../../local-builds/local-build-feed-server'
import type { UpdateSource } from '../../../shared/updater/update-status-types'
import type { TeamUpdatePolicy } from './updater-release-policy'
import { getGenericUpdateFeedOptions } from '../updater-generic-feed-options'

type FeedSource = 'release' | UpdateSource
type ChosenBuildKind = 'local' | 'pinned'

/** Where electron-updater looks for updates: the release feed, a pinned build or a local one. */
export class UpdateFeed {
  private currentSource: FeedSource = 'release'
  private pinned = false
  private readonly selecting = new Set<ChosenBuildKind>()
  // LOCAL (#16): an engine, not electron-updater: SwapLabs macOS builds drive Orca's own installer through the same surface.
  private updater: UpdateEngine | null = null
  private localBuild: LocalBuildFeed | null = null
  // Modifier checks include prereleases but still pin a manifest-probed tag, skipping cancelled RCs.
  private includesPrereleases = false
  private teamControlsPrereleases = false

  get source(): FeedSource {
    return this.currentSource
  }

  /** Pinned release tags still represent deliberate downgrades; bypass newer-only gates. */
  get isPinnedBuild(): boolean {
    return this.pinned
  }

  get isRoutine(): boolean {
    return this.currentSource === 'release' && !this.pinned
  }

  get isSelectingBuild(): boolean {
    return this.selecting.size > 0
  }

  isSelecting(kind: ChosenBuildKind): boolean {
    return this.selecting.has(kind)
  }

  startSelecting(kind: ChosenBuildKind): void {
    this.selecting.add(kind)
  }

  finishSelecting(kind: ChosenBuildKind): void {
    this.selecting.delete(kind)
  }

  get includePrerelease(): boolean {
    return this.includesPrereleases
  }

  get loadedUpdater(): UpdateEngine | null {
    return this.updater
  }

  /** LOCAL (#16): only Squirrel stages a macOS update on download; a staged-bundle engine has nothing to defer. */
  get stagesBundleItself(): boolean {
    return this.updater?.installerReadinessSource === 'staged-bundle'
  }

  autoUpdater(): UpdateEngine {
    if (!this.updater) {
      this.updater = createMacSelfUpdateEngineIfSupported() ?? loadElectronAutoUpdater()
    }
    return this.updater
  }

  pointAt(url: string): void {
    this.autoUpdater().setFeedURL(getGenericUpdateFeedOptions(url))
  }

  useLocalBuild(build: LocalBuildFeed): void {
    this.localBuild = build
    this.currentSource = 'local'
  }

  usePinnedBuild(source: FeedSource): void {
    this.closeLocalBuild()
    this.currentSource = source
    this.pinned = true
  }

  closeLocalBuild(): void {
    const build = this.localBuild
    this.localBuild = null
    if (build) {
      void build.close()
    }
  }

  restoreRelease(): void {
    this.closeLocalBuild()
    this.currentSource = 'release'
    this.pinned = false
    if (this.updater) {
      this.updater.allowDowngrade = false
      this.updater.disableDifferentialDownload = false
      // Pinned jumps enable prereleases; restore the routine channel or future checks silently opt into RC.
      this.updater.allowPrerelease = this.includesPrereleases
    }
  }

  applyTeamChannel(team: TeamUpdatePolicy | undefined, includePrerelease: boolean): void {
    const managed = Boolean(team?.updateChannel || team?.minimumVersion || team?.forceUpdates)
    if (managed || this.teamControlsPrereleases) {
      this.autoUpdater().allowPrerelease = includePrerelease
      this.teamControlsPrereleases = managed
    }
  }

  allowPrereleaseManifests(): void {
    this.autoUpdater().allowPrerelease = true
  }

  followPrereleases(): void {
    if (this.includesPrereleases) {
      return
    }
    // Allow prerelease manifests on the probed generic feed; native GitHub may select cancelled RCs without assets.
    this.allowPrereleaseManifests()
    this.includesPrereleases = true
  }
}
