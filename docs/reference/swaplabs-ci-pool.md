# CI on the self-hosted runners (SwapLabs fork)

Some pull request jobs of `SwapLabsInc/orca` run on the organisation's self-hosted runners (label and runner group `swaplabs-ci-trusted`). Every other job runs on GitHub's runners, as upstream's workflows say.

`config/scripts/swaplabs-ci-pool.mjs` holds the list (`POOL_JOBS`) and writes the one `runs-on` line each listed job carries. Nothing else in the workflow files differs from upstream for this.

## What runs there

A job's key is its workflow file's name and its job id.

| Key                       | Workflow | Job                                                 |
| ------------------------- | -------- | --------------------------------------------------- |
| `pr-code_paths`           | `pr.yml` | detect changes and check repository guards          |
| `pr-preflight_quality`    | `pr.yml` | code quality                                        |
| `pr-typecheck`            | `pr.yml` | typecheck                                           |
| `pr-preflight_generated`  | `pr.yml` | localization and generated files                    |
| `pr-preflight_ratchets`   | `pr.yml` | ratchets                                            |
| `pr-xterm_patch_sync`     | `pr.yml` | xterm patch sync                                    |
| `pr-fish_test`            | `pr.yml` | fish integration test                               |
| `pr-mobile_web_app`       | `pr.yml` | mobile web app bundle                               |
| `pr-cross-version-wire`   | `pr.yml` | cross-version wire compatibility                    |
| `pr-dependency_isolation` | `pr.yml` | dependency isolation under the global virtual store |
| `pr-verify`               | `pr.yml` | PR checks passed                                    |

Only `pr.yml` is changed, on purpose. GitHub lets the fork build create a release only after it has checked the commit's workflow files, and each file that differs from `main` makes that check slower until it times out and refuses the release with a 403. It did so after pull request 181, which changed three files. Until [issue 188](https://github.com/SwapLabsInc/orca/issues/188) is settled, list no job of another workflow file.

## Which runs get the pool

A listed job runs on the pool only when all of these hold. Otherwise it runs on the GitHub runner upstream chose.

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

The variable `CI_POOL_OFF` sends jobs back to GitHub's runners with no commit. Its value is `all`, or a list of keys with commas and no spaces. It can be a repository or an organisation variable; the repository's wins.

```sh
gh variable set CI_POOL_OFF --repo SwapLabsInc/orca --body pr-typecheck,pr-fish_test
gh variable set CI_POOL_OFF --repo SwapLabsInc/orca --body all
gh variable delete CI_POOL_OFF --repo SwapLabsInc/orca
```

A job reads the variable when its run starts. A job already waiting for a pool runner keeps waiting, and GitHub gives up on it after 24 hours: cancel the run and re-run it.

## Pull requests from outside the organisation

The pool is for the organisation's own code. This repository is public, so anyone can open a pull request, and a pull request runs its own copy of the workflow files: it can write `runs-on: swaplabs-ci-trusted` itself, whatever the lines here say.

Anyone can also open a pull request between two branches that already exist here. Its code is ours, but its author is not on the list, so such a run goes to GitHub's runners.

Two things keep a fork's code off the pool:

- **The repository setting** "Require approval for all external contributors" (Settings, Actions, General; set on 15 December 2026). A run caused by anyone who is not a member of the organisation or a collaborator waits until a maintainer approves it.
- **The rule for whoever approves.** Approve a run only when the pull request changes no file under `.github/workflows/`. Then the lines here apply, and the run goes to GitHub's runners. If it changes a workflow file, do not approve: review the change and bring it in on a branch of this repository.

Do not loosen the setting while the runner group admits this repository.

## What differs on the pool

Read from the pool's own runs on 15 December 2026 (pull request 181).

- Steps run as `root` on Ubuntu 26.04, x86-64, in a new container for each job. GitHub's runners: the user `runner` on Ubuntu 24.04, mostly arm64.
- The image has git, curl, jq, sudo, gcc, make, Node and Docker. It has no Rust toolchain, no `xvfb`, and none of the shared libraries Electron and Chromium need.
- A job sees every core of a host that other jobs share.
- `/dev/shm` is 64 MB, and there is no `/dev/fuse`.

## What stays on GitHub's runners

Each of these was tried on the pool and failed, or was not reached. Move one only after it passes there.

| Job                                                                                              | Why                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit tests (`unit-tests.yml`)                                                                    | 26 of 32 shards failed: tests timed out with every shard using all of a shared host's cores, some tests expect not to be root, and the Electron tests need `xvfb-run` |
| static analysis (`pr.yml` `preflight`)                                                           | the Windows title bar check starts Chromium, whose libraries the image lacks                                                                                          |
| package (`pr.yml`)                                                                               | Electron's libraries are missing                                                                                                                                      |
| orcad terminal smoke (`pr.yml`)                                                                  | needs `cargo`                                                                                                                                                         |
| Mobile verify (`mobile.yml`)                                                                     | CocoaPods refuses to run as root, and `rpc:diff` fails                                                                                                                |
| e2e (`e2e.yml`), managed hooks on Node 18, unit plan                                             | did not run in the trial                                                                                                                                              |
| `selection_evidence` (`unit-selection-evidence.yml`), Performance section (`pr-description.yml`) | both pass on the pool; they are one job each in a workflow file the fork must not change (above)                                                                      |
| every macOS and Windows job                                                                      | the pool is Linux only                                                                                                                                                |
| `swaplabs-build.yml`                                                                             | its jobs hold secrets or a token that can write, which no pool job may                                                                                                |

## After an upstream sync

Upstream owns the workflow files. When a sync conflicts in a `runs-on` line, take upstream's line, then:

```sh
node config/scripts/swaplabs-ci-pool.mjs --write
```

Without `--write` the script only checks, and `config/scripts/swaplabs-ci-pool.test.mjs` runs the same check:

- a listed job must carry the generated line, whose fallback is never the pool;
- no other job may write the pool's label, in any case. A label built by an expression or read from a variable is not seen, so never do that;
- no pool job may use the `secrets` context, in its own lines or in the workflow's `env`, or hold a token that can write.

A job whose runner comes from a matrix cannot be listed: its macOS and Windows legs would go to the pool. A job upstream renamed or removed fails the check until it leaves `POOL_JOBS`. A job upstream adds stays on GitHub's runners.

## Adding or removing a job

Edit `POOL_JOBS`, run the script with `--write`, and update the tables above. A job taken off the list gets upstream's runner back, written as `${{ … }}` with spaces if it was an expression.
