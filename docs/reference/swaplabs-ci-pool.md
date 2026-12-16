# CI runners (SwapLabs fork)

The fork's CI jobs run off GitHub's runners where they can. Each job takes the first of these that works for it:

1. the organisation's self-hosted runners (label and runner group `swaplabs-ci-trusted`, "the pool"), for trusted Linux jobs that hold no secret and no token that can write;
2. [Blacksmith](https://docs.blacksmith.sh/blacksmith-runners/overview), for everything else;
3. GitHub's runner, as upstream's workflow says, for what neither can run.

`config/scripts/swaplabs-ci-pool.mjs` holds the lists and writes the one `runs-on` line of every job in the workflow files that run in the fork (`MOVED_FILES`). Upstream's runner stays in the line as the last choice. Nothing else in the workflow files differs from upstream for this.

## What runs on the pool

A job's key is its workflow file's name and its job id.

| Workflow                        | Job ids                                                                                                                                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pr.yml`                        | `code_paths`, `preflight_quality`, `typecheck`, `preflight_generated`, `preflight_ratchets`, `xterm_patch_sync`, `fish_test`, `mobile_web_app`, `cross-version-wire`, `dependency_isolation`, `verify`, `managed_hook_node18` |
| `cloud-verify.yml`              | `security`, `build`, `containers`, `test`                                                                                                                                                                                     |
| `dependency-security.yml`       | `javascript`                                                                                                                                                                                                                  |
| `docs.yml`                      | `check`                                                                                                                                                                                                                       |
| `mobile-native-fingerprint.yml` | `native-fingerprint`                                                                                                                                                                                                          |
| `node-server-tests.yml`         | `changes`, `mobile_web_bundle`, `linux_glibc217_compat`, `desktop_template`                                                                                                                                                   |
| `pr-description.yml`            | `performance`                                                                                                                                                                                                                 |
| `unit-plan.yml`                 | `plan`                                                                                                                                                                                                                        |
| `unit-selection-evidence.yml`   | `selection_evidence`                                                                                                                                                                                                          |

`managed_hook_node18`, `desktop_template` and `plan` did not run in the trial: nothing in it asks for them.

## Which runs get the pool

A listed job runs on the pool only when all of these hold. Otherwise it runs on Blacksmith.

- The repository is `SwapLabsInc/orca`.
- A person caused the event (an account of type `User`), not an app.
- The event is a push, a manual run, or a pull request from a branch of this repository whose author is listed in the variable `CI_POOL_AUTHORS`.
- `CI_POOL_OFF` does not name the job.

## Who may use the pool

The repository variable `CI_POOL_AUTHORS` lists the GitHub logins whose pull requests use the pool, with commas and no spaces. Unset or empty, no pull request does. Add a person who has write access here, and nobody else:

```sh
gh variable get CI_POOL_AUTHORS --repo SwapLabsInc/orca
gh variable set CI_POOL_AUTHORS --repo SwapLabsInc/orca --body Anatolie,RobertClarke,kiwidream,djh58,swaplabsbot,vik840
```

Why a list: GitHub's own answer (`author_association`) calls a member whose membership is private a contributor, the same as the hundreds of upstream contributors in this fork's history. With that as the rule, run 49671055705 sent every job of a member's pull request to GitHub's runners.

## Sending a job back

Two variables move jobs with no commit. Each can be a repository or an organisation variable; the repository's wins.

- `CI_POOL_OFF` sends pool jobs to Blacksmith. Its value is `all`, or a list of keys with commas and no spaces.
- `CI_BLACKSMITH_OFF` set to `all` sends every Blacksmith job to GitHub's runners, for an outage or a spending limit there.

```sh
gh variable set CI_POOL_OFF --repo SwapLabsInc/orca --body pr-typecheck,pr-fish_test
gh variable set CI_BLACKSMITH_OFF --repo SwapLabsInc/orca --body all
gh variable delete CI_POOL_OFF --repo SwapLabsInc/orca
```

A job reads the variables when its run starts. A job already waiting for a runner keeps waiting, and GitHub gives up on it after 24 hours: cancel the run and re-run it.

## Pull requests from outside the organisation

The pool is for the organisation's own code, and a pull request runs its own copy of the workflow files: it can write `runs-on: swaplabs-ci-trusted` itself, whatever the lines here say. This repository is public, so three things keep a stranger's code off the pool:

- **Only collaborators can open a pull request** (`pull_request_creation_policy` is `collaborators_only`, set on 16 December 2026).
- **The repository setting** "Require approval for all external contributors" (Settings, Actions, General; set on 15 December 2026) holds any run a stranger still causes until a maintainer approves it. Do not approve one that changes a file under `.github/workflows/`.
- **`CI_POOL_AUTHORS`**: a pull request by anyone who is not on the list goes to Blacksmith.

```sh
gh api repos/SwapLabsInc/orca --jq .pull_request_creation_policy
```

Do not loosen the first two while the runner group admits this repository.

## What differs on the pool

Read from the pool's own runs on 15 December 2026 (pull request 181).

- Steps run as `root` on Ubuntu 26.04, x86-64, in a new container for each job. GitHub's runners: the user `runner` on Ubuntu 24.04, mostly arm64.
- The image has git, curl, jq, sudo, gcc, make, Node and Docker. It has no Rust toolchain, no `xvfb`, and none of the shared libraries Electron and Chromium need.
- A job sees every core of a host that other jobs share.
- `/dev/shm` is 64 MB, and there is no `/dev/fuse`.

## Blacksmith

`BLACKSMITH` in the script maps each of GitHub's labels to Blacksmith's runner with the same number of cores. Blacksmith's only current Windows image is Server 2025, so it also stands in for `windows-2022`. Jobs that hold a secret or a token that can write, such as all of `swaplabs-build.yml`, go here and never to the pool.

`JOB_RUNNERS` holds the exceptions. These Linux jobs failed on the pool and run on Blacksmith (x64 unless noted):

| Job                                                         | Why not the pool                                       |
| ----------------------------------------------------------- | ------------------------------------------------------ |
| static analysis (`pr.yml` `preflight`)                      | Chromium's libraries are missing                       |
| package (`pr.yml`), e2e (`e2e.yml`), task benchmark         | Electron's libraries and `xvfb-run` are missing        |
| orcad terminal smoke (`pr.yml`, ARM), Rust dependency check | no `cargo`                                             |
| Mobile verify (`mobile.yml`, ARM)                           | CocoaPods refuses to run as root, and `rpc:diff` fails |

## What stays on GitHub's runners

| Job                                                        | Why                                                                                                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit tests (`unit-tests.yml`)                              | Blacksmith: nine test files fail, because its bash prints a sudo hint and its disk hides a swapped file. The pool: 26 of 32 shards failed (root, shared cores, no `xvfb`) |
| Intel macOS and Windows on ARM, in every workflow          | Blacksmith has no such runner                                                                                                                                             |
| Rust checks, macOS leg (`rust-native.yml`)                 | Blacksmith's image has a newer Rust, whose Clippy rejects upstream's code                                                                                                 |
| Pi provider check, Windows leg (`pi-provider-runtime.yml`) | fails there in 2 runs of 3: its temporary folder is still in use when it cleans up                                                                                        |
| real WSL terminal (`windows-wsl-e2e.yml`)                  | WSL does not start on Blacksmith                                                                                                                                          |
| scheduled runs, and runs for a push to `main`              | they read the workflow files of `main`, which must stay upstream's                                                                                                        |

## After an upstream sync

Upstream owns the workflow files. When a sync conflicts in a `runs-on` line, take upstream's line, then:

```sh
node config/scripts/swaplabs-ci-pool.mjs --write
```

Without `--write` the script only checks, and `config/scripts/swaplabs-ci-pool.test.mjs` runs the same check:

- every job in a moved file must carry the generated line, whose last choice is never the pool;
- no unlisted job may write the pool's label, in any case. A label built by an expression or read from a variable is not seen, so never do that;
- no pool job may use the `secrets` context, in its own lines or in the workflow's `env`, or hold a token that can write.

A job whose runner comes from a matrix cannot be a pool job: its macOS and Windows legs would go there too. A job upstream renamed or removed fails the check until it leaves `POOL_JOBS`. A job upstream adds to a moved file goes to Blacksmith; a new workflow file stays on GitHub's runners until it joins `MOVED_FILES`.

## Adding or removing a job

Edit `POOL_JOBS`, `MOVED_FILES` or `JOB_RUNNERS`, run the script with `--write`, and update the tables above. Move a job only after it passes on its new runner. A push to a `fork-test/` branch tries `swaplabs-build.yml` without publishing. A file taken off `MOVED_FILES` gets upstream's lines back.
