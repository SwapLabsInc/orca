import { vi, type Mock } from 'vitest'
import type { LatestStableReleaseTagResult } from './updater/releases/updater-latest-stable-release'

/** The harness's app mock, which the mac self-update engine also asks for `getPath('exe')`. */
type HarnessAppMock = { getVersion: Mock<() => string> }

type LatestStableReleaseTagMock = Mock<() => Promise<LatestStableReleaseTagResult>>

type SourceFeedMocks = {
  /** Resolves `{ kind: 'ready' }` unless a test says the pinned tag's manifest disagrees. */
  verifyReleaseTagManifestMock: Mock<(...args: unknown[]) => unknown>
  /** Resolves the harness app's own version as the latest stable unless a test says otherwise. */
  fetchLatestStableReleaseTagMock: LatestStableReleaseTagMock
}

/**
 * LOCAL: the fork's members of the shared updater harness: download URLs for any release source's
 * repository, the pinned tag's manifest check, the stable fallback's lookup (its own module
 * upstream), and the app path the mac self-update engine reads.
 * `extend` adds the fork's mocks and their reset to the harness's own, which sits at its line limit.
 */
export function createSourceFeedMocks(app: HarnessAppMock): {
  members: {
    getReleaseDownloadUrl: (tag: string, source?: { repo: string }) => string
    verifyReleaseTagManifest: Mock<(...args: unknown[]) => unknown>
  }
  latestStableRelease: () => { fetchLatestStableReleaseTag: LatestStableReleaseTagMock }
  mocks: SourceFeedMocks
  extend: <T extends { resetUpdaterMocks: () => void }>(mocks: T) => T & SourceFeedMocks
} {
  Object.assign(app, { getPath: vi.fn(() => '/Applications/Orca.app/Contents/MacOS/Orca') })
  const verifyReleaseTagManifestMock = vi.fn<(...args: unknown[]) => unknown>()
  const fetchLatestStableReleaseTagMock: LatestStableReleaseTagMock = vi.fn()
  return {
    members: {
      getReleaseDownloadUrl: (tag, source) =>
        `https://github.com/${source?.repo ?? 'stablyai/orca'}/releases/download/${tag}`,
      verifyReleaseTagManifest: verifyReleaseTagManifestMock
    },
    latestStableRelease: () => ({ fetchLatestStableReleaseTag: fetchLatestStableReleaseTagMock }),
    mocks: { verifyReleaseTagManifestMock, fetchLatestStableReleaseTagMock },
    extend: (mocks) => ({
      ...mocks,
      verifyReleaseTagManifestMock,
      fetchLatestStableReleaseTagMock,
      resetUpdaterMocks: () => {
        mocks.resetUpdaterMocks()
        // Why ready: only a test about a disagreeing manifest should see a refusal.
        verifyReleaseTagManifestMock.mockReset().mockResolvedValue({ kind: 'ready' })
        fetchLatestStableReleaseTagMock.mockReset().mockResolvedValue({ tag: 'v1.0.51' })
      }
    })
  }
}
