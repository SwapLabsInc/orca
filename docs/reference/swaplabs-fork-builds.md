# SwapLabs fork builds

`LOCAL:` the SwapLabs fork (`SwapLabsInc/orca`) builds its integration branch,
`swaplabs/main`, with its own pipeline and publishes the result as a public
prerelease on the fork's own releases page. Installed fork builds update from
that source; upstream releases never replace them. This page covers what
triggers a build, where it lands and how to force one. The fork policy (which
branch a change goes to, the `LOCAL:` prefix) lives in the `orca-fork-maintenance`
skill, and the manual build procedure in `orca-fork-ops`.

## What triggers a build

[`.github/workflows/swaplabs-build.yml`](../../.github/workflows/swaplabs-build.yml)
runs on every push to `swaplabs/main`. A mirror sync ends with a push there, so a
sync is a build. The workflow only runs when `github.repository` is
`SwapLabsInc/orca`, like upstream's release workflows only run on `stablyai/orca`.
A push to a `fork-test/**` branch runs it too, as a [test build](#test-builds)
that never becomes a release.

Runs are serialised in one concurrency group: a burst of pushes collapses to the
newest queued run, and a run that is already uploading is never cancelled. The
first job also skips the build when the branch head already has a published fork
release (it reads the commit recorded in the newest release body), so re-running
a sync that changed nothing costs a few seconds.

Legs:

| Leg                                                   | Runner                                             | Required    | Signing                                                                                                                                   |
| ----------------------------------------------------- | -------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Linux x64 (AppImage, deb, rpm)                        | Blacksmith, Ubuntu 24.04                           | yes         | n/a                                                                                                                                       |
| Linux arm64 (AppImage, deb, rpm)                      | Blacksmith, Ubuntu 24.04 ARM                       | yes         | n/a                                                                                                                                       |
| macOS x64 + arm64 (DMG, update zip + signed manifest) | x64: `macos-15-intel`; arm64: Blacksmith, macOS 15 | best-effort | SwapLabs self-signed certificate, not notarized; ad-hoc and download-only when the [signing material](#macos-signing-material) is missing |

The runners come from [`swaplabs-ci-pool.md`](./swaplabs-ci-pool.md): Blacksmith's, and GitHub's for Intel
macOS, which Blacksmith does not have. The macOS signing secrets are therefore
present on a Blacksmith machine during the arm64 leg.

There is no Windows leg. macOS builds carry no Apple signature, so Gatekeeper
prompts on the first launch of a DMG install either way. Nothing runs tests;
upstream PR CI already gated every mirrored commit, and local changes are
reviewed on their fork PR.

Upstream's Wayland clipboard build image (`native/wayland-clipboard/Dockerfile`)
installs its packages from `mirrors.mit.edu` only. The Linux legs build that
image before the app. When it does not build, they rewrite their checkout's copy
to install from `archive.ubuntu.com` and `ports.ubuntu.com`, build it again (up
to three attempts), and the run carries a warning.

## Where it lands

Releases publish to `https://github.com/SwapLabsInc/orca/releases` with
`GITHUB_TOKEN`; no App token or PAT is involved. Each run:

1. computes one identity in the preflight job (see below) so both Linux legs stamp
   the same version minute;
2. creates a **draft** release under the fork tag, targeting the built commit;
3. builds each leg with `--publish never` and uploads its artifacts with
   `gh release upload` (electron-builder's publisher can only upload into
   `v<version>`, which is not the fork tag form);
4. verifies `latest-linux.yml` and `latest-linux-arm64.yml` are uploaded, carry the
   stamped version and sit next to their AppImages;
5. flips the draft live as a prerelease and prunes the series to the newest 30;
6. discards the draft whenever the publish job did not succeed. The macOS leg
   never gates the flip, so a macOS failure — before or after it — leaves a live
   release without macOS assets rather than blocking or removing it.

### macOS update assets

electron-updater cannot install a fork build on macOS: its `MacUpdater` hands the
zip to Squirrel.Mac, which requires the new bundle to satisfy the running app's
Developer ID designated requirement, and the fork has no Apple credentials. So
`latest-mac.yml` is never uploaded (the leg packages `--mac dmg` only and the
verify step fails on one), and the fork's own updater in the app installs from a
contract of three assets per architecture (`arm64`, `x64`), uploaded in this order
(the manifest last, so one the app can see always has its zip and its signature):

| Asset                                 | Content                                                                                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `orca-macos-<arch>.zip`               | the signed `Orca.app`, zipped with `ditto -c -k --keepParent` so symlinks and the signature survive `ditto -x -k`                                                                                                                                                  |
| `swaplabs-update-mac-<arch>.json.sig` | base64 Ed25519 signature over the manifest's exact bytes                                                                                                                                                                                                           |
| `swaplabs-update-mac-<arch>.json`     | canonical JSON, no whitespace or trailing newline, keys in this order: `schema` (1), `source` (`swaplabs`), `version`, `arch`, `file`, `size`, `sha512` (base64), `bundleId` (`com.stablyai.orca`), `commit` (12 hex), `designatedRequirementSha256`, `releasedAt` |

`designatedRequirementSha256` is the SHA-256 of the text after `designated => `
in `codesign -d -r- Orca.app`, trimmed. It is stable for one certificate and
bundle id, and the app installs only a bundle whose requirement equals its own;
an ad-hoc signature pins a per-build `cdhash` instead, which the manifest script
refuses, so an unsigned bundle can never be published as installable.

[`config/scripts/swaplabs-mac-update-manifest.mjs`](../../config/scripts/swaplabs-mac-update-manifest.mjs)
`emit` writes the manifest and signature from the bundle and the zip, signing with
the `SWAPLABS_UPDATE_SIGNING_KEY` secret; `verify` re-checks a manifest, its
signature and its zip against the public key in `ORCA_SWAPLABS_UPDATE_PUBLIC_KEY`,
the same value the app is compiled with. The mac leg runs `verify` twice: on the
local files before any upload (a key pair mismatch fails the run, not every user's
update check) and on the assets downloaded back from the release. The second check
also runs when an upload step failed part-way (the release may already be live),
and retries the download. If it fails, or cannot run because the assets could not
be downloaded, every manifest and signature still attached is deleted from the
release before the step fails, so a live release never carries a manifest the app
would refuse or one this step could not check; the DMGs stay as download-only assets.

In the app bundle, signing is the config's existing path with a different identity:
the keychain step exports `CSC_NAME` (the certificate's common name, `SwapLabs Orca`)
and `CSC_KEYCHAIN`, electron-builder finds the identity through its non-Apple
certificate fallback, and `afterPack` signs the nested helpers through the
`ORCA_COMPUTER_MACOS_SIGN_IDENTITY ?? CSC_NAME` lookup it already had. Hardened
runtime, notarization and `forceCodeSigning` stay off (`ORCA_MAC_RELEASE` unset).

### Version, tag and title

[`config/scripts/swaplabs-build-version.mjs`](../../config/scripts/swaplabs-build-version.mjs)
emits three spellings of one identity. `orca-fork-ops` in SwapLabsInc/SwapLabs does
not emit the same strings today: its tag and version carry no stamp.
SwapLabsInc/SwapLabs#608 tracks bringing the skill in line.

| Form          | Example                                                    | Notes                                                                                                 |
| ------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| App version   | `1.4.197-swaplabs.202609241530`                            | `<base>-swaplabs.<YYYYMMDDHHMM>[.<delta>]`; the base comes from upstream's newest release tag (below) |
| Release tag   | `swaplabs-v1.4.197+202609241530`                           | `swaplabs-v<base>+<stamp>[.<delta>]`; the updater maps it to the app version and back (see below)     |
| Release title | `1.4.197-swaplabs.202609241530 • Sep 24, 8:30AM • abc1234` | builds from before 2026-12-16 read the version here; keep it leading the title                        |

The stamp precedes the delta so builds order by time. `ORCA_BUILD_IDENTITY` stays
unset, so fork builds are silent in telemetry like the dev channels.

The base comes from the `v*` release tags, which `orca-fork-ops` copies from
upstream on every sync, with `package.json` only as a floor: upstream bumps its
version on each release's tag, so `package.json` on `main` falls behind what it
shipped (1.4.214 while v1.4.247 was out). `resolveDevChannelBaseVersion`, which
upstream's hourly and daily builds use for the same reason, returns the patch
after the highest tagged version once it has shipped stable (the version itself
while only its prereleases exist), without an `-rc.N` tail; a lookup that fails
or finds no release version fails the build. A sync stopped for a
decision has already copied the new tags, so a build in that window carries the
next base without all of that release's code; the commit in the release body
says what a build contains.

### Packaging identity

The version is the whole identity: an app whose version carries `-swaplabs.` is a
fork build and updates only from `SwapLabsInc/orca`; any other version behaves as
upstream's app. Every leg is built with `ORCA_LOCAL_BUILD_VERSION` (which
electron-builder stamps into the packaged `package.json`), `ORCA_BUILD_COMMIT` and
`ORCA_SWAPLABS_UPDATE_PUBLIC_KEY` (the `SWAPLABS_UPDATE_PUBLIC_KEY` variable, empty
when unset, which disables the macOS updater in the app). electron-builder gets
`-c.publish.owner=SwapLabsInc` on its command line, so
`config/electron-builder.config.cjs` stays upstream's file.
[`config/scripts/verify-swaplabs-packaging.mjs`](../../config/scripts/verify-swaplabs-packaging.mjs)
runs twice per leg. Before the app build it loads the electron-builder config under
the job's env and fails unless the stamped version reaches `extraMetadata.version`;
on macOS it also refuses any `CSC_NAME` other than the SwapLabs identity and a
public key that does not parse. After packaging, `--packaged <resources dir>` reads
the version out of `app.asar` and the owner out of `app-update.yml`, and fails a
build that would update from upstream.

`ORCA_RELEASE_SOURCES`, `ORCA_PUBLISH_OWNER` and `ORCA_PUBLISH_REPO` are no longer
read by anything; a host or script that still exports them changes nothing.

## How an installed build updates

`LOCAL:` a fork build runs upstream's updater against one fixed source. The fork's
side is [`src/shared/updater/swaplabs-release.ts`](../../src/shared/updater/swaplabs-release.ts),
and upstream's files call into it at the few places that name a repository:

- **Which releases exist.** The feed is `SwapLabsInc/orca/releases.atom`. It also
  lists the `v*` tags copied from upstream, which are never releases of the fork:
  only a `swaplabs-v<base>+<stamp>[.<delta>]` tag is read, and it is mapped to its
  app version (`<base>-swaplabs.<stamp>[.<delta>]`). The feed holds ten entries, so
  after a run of copied tags it may list no fork release at all; the check then
  reads GitHub's release list for the repository. "Up to date" is reported only when
  every list the check needed was read; a feed with no fork release and an unreadable
  list is the same retryable error as an unreachable server. A team's minimum version
  is kept: a fork release below it is not offered.
- **Where a build is downloaded from.** Every download URL is built from the app
  version and the fork's download base. A tag that is not the fork's has no URL, and
  the last step before an updater receives a feed replaces anything outside that
  base (or a loopback local build) with a URL that offers nothing, and logs it.
- **What stays upstream's.** Update delay, team policies, the daemon-protocol hold,
  nudges, the update card and the Settings → Updates row are upstream's code, reading
  fork releases. The hidden channel picker lists fork builds under Stable and can
  pin an older one; its other channels are empty.
- **Paired servers.** A fork host does not advertise `updater.pinned-version.v1`,
  and a fork desktop never pins a release on a server: each host checks its own
  feed. A pinned upstream tag sent to a fork host ends in an error.

A build named with `ORCA_SWAPLABS_DELTA` keeps its stamp in both spellings
(`1.4.197-swaplabs.202609241530.resume.1`, `swaplabs-v1.4.197+202609241530.resume.1`).
A release whose tag has no stamp (`swaplabs-v1.4.197+resume.1`, the form this script
emitted before 2026-12-16) cannot be mapped to a version and is never offered in-app.

## Waking the devvms pin

Once a release goes live, the `notify-devvms` job sends an `orca-fork-release`
repository dispatch to SwapLabsInc/SwapLabs. That starts its `Orca fork pin`
workflow at once, rather than at its next hourly check. The workflow then
smoke-tests the build and re-pins the minidev fork hosts to it.

`GITHUB_TOKEN` cannot reach another repository, so the job reads the Actions
secret `SWAPLABS_DEVVMS_DISPATCH_TOKEN`. Use a fine-grained token limited to
SwapLabsInc/SwapLabs with **Contents: read and write**, which is what the dispatches
API requires. Nothing else in this workflow reads that secret. Without it, or
when the dispatch fails, the job prints a notice or warning and the build stays
green, because the hourly check still picks the release up.

## Slack note for each build

The `notify-build` job sends an `orca-fork-build` repository dispatch to
SwapLabsInc/SwapLabs as soon as the release goes live, or once the run cannot
publish. It carries the outcome (`published`, `failed` or `cancelled`), the
commit, the run id, and the tag when published. Its `Orca sync note` workflow
posts the note to Slack once per outcome and run. A published note does not wait
for the macOS leg, which is best-effort. The job uses the same token as
`notify-devvms`, and a missing token or failed dispatch leaves the build green.

## macOS signing material

The mac leg signs and publishes update manifests only when three Actions secrets
and one variable exist on `SwapLabsInc/orca`; with any of them missing it prints a
`::warning::` naming what is absent and builds the ad-hoc, download-only DMG. A
maintainer creates them once, on macOS or Linux with `openssl` on `PATH`:

```sh
node config/scripts/swaplabs-mac-signing-setup.mjs --out-dir ~/swaplabs-signing
```

[`config/scripts/swaplabs-mac-signing-setup.mjs`](../../config/scripts/swaplabs-mac-signing-setup.mjs)
refuses a directory inside the repository and never overwrites existing material.
It generates a self-signed RSA-2048 code-signing certificate (CN `SwapLabs Orca`,
Code Signing EKU, 10 years by default, `--days` to change) packed as a
password-protected `.p12`, plus an Ed25519 key pair for the manifest, then prints
the `gh secret set` / `gh variable set` commands and the public key. No secret is
printed.

| Name                          | Kind     | Value                                                                                                       |
| ----------------------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| `SWAPLABS_UPDATE_SIGNING_KEY` | secret   | Ed25519 private key, PKCS8 PEM (`swaplabs-update-signing-key.pem`)                                          |
| `SWAPLABS_MAC_CERT_P12`       | secret   | base64 of `swaplabs-mac-cert.p12`                                                                           |
| `SWAPLABS_MAC_CERT_PASSWORD`  | secret   | contents of `swaplabs-mac-cert.password`, exactly (the file has no trailing newline)                        |
| `SWAPLABS_UPDATE_PUBLIC_KEY`  | variable | raw 32-byte Ed25519 public key, base64; compiled into every fork build as `ORCA_SWAPLABS_UPDATE_PUBLIC_KEY` |

In the run, the `.p12` is imported into a keychain created for the job under
`$RUNNER_TEMP` with a random password, the decoded file is removed immediately, and
the certificate is added as a code-signing trust root in the admin domain, because
`security find-identity -v` (what electron-builder and osx-sign consult) lists only
trusted identities and a self-signed certificate is its own root. The keychain is
deleted at the end of the job, in a step bounded to two minutes that cannot fail the
build; the trust setting is left to die with the VM, because removing it hung every
signed run until the 90-minute job timeout. The `.p12` uses the
SHA1/3DES container algorithms on purpose: OpenSSL 3's AES default is rejected by
`security import`.

Rotating either key strands installed builds: the app accepts only its own
certificate's designated requirement and only manifests signed by the key it was
compiled with. Treat the output directory as the only copy and back it up
privately.

## macOS self-updates (SwapLabs → SwapLabs)

`LOCAL:` upstream's macOS updater hands the downloaded zip to Squirrel.Mac, which
only installs a bundle that satisfies the running app's Developer ID designated
requirement. A fork build cannot meet that, so a SwapLabs build on macOS updates
itself through Orca's own installer in `src/main/updater/mac-self-update/`. It is
shaped like electron-updater (same events, same `checkForUpdates` /
`downloadUpdate` / `quitAndInstall` surface), so the updater state machine, the
Updates buttons, the update card, nudges, the quit-and-install sequence and the
exit watchdog run unchanged. Linux fork builds and every non-fork build still go
through electron-updater.

### When it is active

All of these must hold, or the Mac assets stay download-only:

- macOS, packaged build;
- the process is not a supervised `orca serve` (one started by the serve
  supervisor, which hands it `ORCA_SERVE_UPDATE_HANDOFF_PATH`);
- the running version is a fork version (`…-swaplabs.<stamp>`);
- the build was compiled with `ORCA_SWAPLABS_UPDATE_PUBLIC_KEY` (the raw 32-byte
  Ed25519 public key, base64; validated by the packaging check before the build
  and again by the app, which ignores a key that does not parse);
- the running bundle's designated requirement is identity-bound (`certificate
  leaf = …`), read once with `codesign -d -r-`. An ad-hoc signature is
  `cdhash`-bound, so no later build could ever match it; the installer then
  refuses the check with a message that says to install by hand.

A supervised `orca serve` does not self-update: its check finds no `latest-mac.yml`
and reports nothing to install, and a lifecycle diagnostic
(`updater_mac_self_update_inactive`, reason `supervised-serve`) says why, once per
process. The helper's swap, relaunch and health watch are written
for the desktop app (a window is the health signal) while the supervisor restarts
a serve from the bundle on its own terms; teaching the two to cooperate is a
possible follow-up, not part of this installer. An unsupervised headless `orca
serve` defers downloads and installs as it always has.

While the installer is active, "Check for local build" is refused once a build is
chosen: the installer reads only a fork release's signed manifest, and a local
build is never signed with the SwapLabs release identity. The message says to
install it by hand.

### Release assets the app consumes

Per macOS slice (`arm64`, `x64`), uploaded in this order, manifest last:

1. `orca-macos-<arch>.zip` — the `.app`, `ditto -c -k --keepParent`.
2. `swaplabs-update-mac-<arch>.json` — canonical JSON, no trailing newline:
   `schema` (1), `source` (`swaplabs`), `version`, `arch`, `file`, `size`,
   `sha512` (base64), `bundleId` (`com.stablyai.orca`), `commit`,
   `designatedRequirementSha256` (hex sha256 of the text after `designated => `
   in `codesign -d -r- <app>`, trimmed), `releasedAt` (ISO-8601).
3. `swaplabs-update-mac-<arch>.json.sig` — base64 Ed25519 signature over the
   exact bytes of (2).

`latest-mac.yml` stays absent so electron-updater never tries Squirrel. On a build
where the installer is supported, the readiness probe reads the JSON manifest in
place of `latest-mac.yml` and calls a release ready only when the manifest names
this slice's zip and the zip and the `.sig` both answer. The release list counts a
macOS release as installable by its manifest; a DMG or a stray `latest-mac.yml`
does not make it so.

### What a check, a download and a restart do

- **Check**: the existing atom-feed preflight pins the newest fork tag, then the
  engine fetches the manifest and its signature through the main process's HTTP
  client, which applies Orca's proxy settings (64 KiB / 1 KiB caps, enforced while
  the body streams so an oversized response is cut off rather than buffered). It
  refuses a feed that is not a fork release's download directory, and then refuses
  unless, in this order, the signature verifies, the manifest parses, `source`,
  `arch` and `bundleId` match, the version is a fork version and is newer
  (routine) or exactly the version the pinned tag names, and
  `designatedRequirementSha256` equals the running bundle's. Nothing is read from
  the manifest before the signature check.
- **Download**: the zip streams into `<userData>/mac-self-update/downloads/`
  through a stream pipeline, under the size and sha512 the signed manifest fixed
  (a transfer past the size is abandoned; a full or unwritable disk is a retryable
  error, not a crash), then `ditto -x -k` unpacks it into `.<App>-update-staging/`
  beside the bundle, on the same volume so the swap is a rename. The staged
  bundle must pass `codesign --verify --deep --strict`, carry the expected
  `CFBundleIdentifier` and `CFBundleShortVersionString`, and have the same
  designated requirement as the running app. Only then is
  `com.apple.quarantine` stripped and `update-downloaded` emitted, which is also
  the installer-ready signal Squirrel would have given. Any failure removes the
  staging directory and the zip; the update card's release-notes link opens the
  tag's release page. An app that cannot be written, or whose parent
  folder cannot (probed with a real directory, since the swap renames there), is
  refused before anything is staged or downloaded, as a non-retryable error.
  Nothing from the download is executed at any point; the only
  programs run are `codesign`, `PlistBuddy`, `ditto` and `xattr` under `/usr`.
- **Restart to update**: the existing quit-and-install sequence runs (session
  save, terminal daemon handling, exit watchdog), then the engine records
  `install-state.json` and starts a detached `/bin/sh -c` helper. The script is a
  fixed string in `mac-self-update-helper.ts`; every path and number is an argv
  entry. It waits for the app pid to exit, moves the bundle to
  `.<App>-update-rollback/`, moves the staged bundle into place, relaunches with
  `/usr/bin/open`, and waits up to 90 s for the health marker the new app writes
  once its first window can paint (`ready-to-show`), and on no other signal: a
  renderer that hangs or crashes before that is never certified, so the helper
  rolls it back. Without the marker, the helper stops the new build (SIGTERM,
  then SIGKILL), restores the rollback and relaunches the previous build. A new
  build still on the process table after SIGKILL holds the single-instance lock,
  so the helper then leaves both bundles where they are, relaunches nothing and
  records `new-app-still-running`. Every earlier failure that leaves the previous
  bundle in place (staged bundle missing, no rollback folder, either rename
  refused) relaunches it as well, so a failed update never leaves Orca closed.
- **Next launch**: `reportMacSelfUpdateLaunchOutcome` writes the health marker,
  records `updater_mac_self_update_completed` or `…_failed` with the helper's
  one-word outcome, shows a rollback as an error in the update card, discards a
  bundle that never installed, and prunes the rollback a few minutes after a
  healthy launch.

### Not verified on a real Mac

- TCC grants surviving the swap with the self-signed identity.
- Gatekeeper on relaunch after the quarantine strip, for a non-notarized bundle.
- Renaming the bundle under a still-running terminal daemon.
- `open` relaunching promptly after the previous instance's exit.

## How to force a build

From the Actions tab pick **SwapLabs Fork Build**, **Run workflow**, tick
**force**. Or:

```sh
gh workflow run swaplabs-build.yml --repo SwapLabsInc/orca --ref swaplabs/main -f force=true
```

`force` bypasses the freshness skip only. The workflow always builds the tip of
`swaplabs/main`, whatever ref the workflow file was dispatched from, so a dispatch
from a topic branch cannot ship that branch under the fork identity. Every `gh`
call names `--repo`; the fork's parent is `stablyai/orca` and `gh` defaults there.

To build by hand, follow `orca-fork-ops` §2. Its `ORCA_LOCAL_BUILD_VERSION` is what
makes the result a fork build that updates from the fork; a hand build without it
is upstream's app. Add `-c.publish.owner=SwapLabsInc` to the electron-builder call
and run the packaging check with `--packaged` on the result.

## Test builds

A test build runs a branch through the whole pipeline before it reaches
`swaplabs/main`, and gives a signed build to try on one machine. Start one by
pushing the branch under `fork-test/`:

```sh
git push swaplabs HEAD:refs/heads/fork-test/<name>
```

Only a push starts one; a `workflow_dispatch` from such a branch is still a real
build of `swaplabs/main`. A test build differs from a real one in these ways and
no others:

- It builds the pushed commit, and is never skipped as already built.
- Its version is stamped 24 hours in the past, in the same form
  (`<base>-swaplabs.<stamp>`). The newest published fork build is therefore an
  update for it, provided that build has the same base or a later one and was
  built after the stamp. A test build is never newer than a real build of the
  same day.
- Its artifacts go into a draft release titled `TEST build of <branch> at <sha>`,
  under the tag name `fork-test-<version>-run<run id>.<attempt>`. The draft is
  never published, so no git tag exists for it and no installed build is offered
  it: a draft is in neither the feed nor the release list other accounts see, and
  the tag name is not a fork release tag for the updater or for the devvms pin.
- The flip to live, the prune, the devvms wake-up and the Slack note are skipped.
- It runs in a concurrency group of its own per branch, apart from real builds.

Every leg and check is the real one: the packaging identity, the packaged-app
check, both Linux manifests and their version, and the macOS signing, manifest and
download-back verification with the fork's own material.

The artifacts are on the draft, visible to accounts with write access under
**Releases → Drafts**, or:

```sh
gh release download <tag> --repo SwapLabsInc/orca --pattern 'orca-macos-arm64.dmg'
```

A test build whose Linux legs fail discards its own draft. One that built keeps
it: the next real build deletes test drafts older than 7 days. To remove one
sooner, and the branch with it:

```sh
gh release delete <tag> --repo SwapLabsInc/orca --yes
git push swaplabs --delete fork-test/<name>
```

## First-run checklist

None of this has run on the fork yet; these were not verifiable from a checkout:

- Actions must be enabled on `SwapLabsInc/orca`, with workflow permissions set to
  read and write so `GITHUB_TOKEN` can create releases.
- The org must be able to allocate Blacksmith runners and GitHub's `macos-15-intel`.
- The keychain import, trust and `codesign` behaviour of the mac leg ran on
  `macos-15` from 2026-09-28: `sudo security add-trusted-cert -d` makes the
  self-signed identity "valid" headlessly, and the manifest step (which refuses a
  `cdhash` requirement) produced signed manifests for both arches. Installing and
  self-updating on a real Mac is still the operator's test.
