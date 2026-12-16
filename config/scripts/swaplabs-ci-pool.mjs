import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { parse } from 'yaml'

// LOCAL: where the fork's CI jobs run, and the one `runs-on` line each of them carries: the
// organisation's self-hosted runners for the listed jobs, Blacksmith for the rest. Why a script:
// upstream owns these workflow files, so a sync takes upstream's line and `--write` puts the
// fork's back (docs/reference/swaplabs-ci-pool.md).

export const POOL_LABEL = 'swaplabs-ci-trusted'
export const POOL_REPOSITORY = 'SwapLabsInc/orca'
export const WORKFLOW_DIRECTORY = new URL('../../.github/workflows/', import.meta.url)

// A job's key is its workflow file's name and its id; CI_POOL_OFF names keys.
export const POOL_JOBS = {
  'pr.yml': [
    'code_paths',
    'preflight_quality',
    'typecheck',
    'preflight_generated',
    'preflight_ratchets',
    'xterm_patch_sync',
    'fish_test',
    'mobile_web_app',
    'cross-version-wire',
    'dependency_isolation',
    'verify',
    'managed_hook_node18'
  ],
  'cloud-verify.yml': ['security', 'build', 'containers', 'test'],
  'dependency-security.yml': ['javascript'],
  'docs.yml': ['check'],
  'mobile-native-fingerprint.yml': ['native-fingerprint'],
  'node-server-tests.yml': ['changes', 'mobile_web_bundle', 'linux_glibc217_compat'],
  'pr-description.yml': ['performance'],
  'unit-selection-evidence.yml': ['selection_evidence']
}

// The workflow files whose jobs run in the fork: on its pull requests, on a push to
// swaplabs/main, or called by one of those.
export const MOVED_FILES = [
  'ci-cache-warmup-platform-jobs.yml',
  'ci-cache-warmup-platforms.yml',
  'ci-cache-warmup.yml',
  'cloud-verify.yml',
  'computer-e2e.yml',
  'computer-macos-native.yml',
  'computer-task-benchmark.yml',
  'dependency-security.yml',
  'docs.yml',
  'e2e.yml',
  'journal-file-lock.yml',
  'mobile-native-fingerprint.yml',
  'mobile.yml',
  'node-server-tests.yml',
  'orca-server-artifact.yml',
  'performance-contracts.yml',
  'pi-owner-runtime.yml',
  'pi-provider-runtime.yml',
  'pr-description.yml',
  'pr.yml',
  'rust-native.yml',
  'swaplabs-build.yml',
  'unit-plan.yml',
  'unit-selection-evidence.yml',
  'unit-tests.yml',
  'win-orcad-serve-switch-e2e.yml',
  'windows-typecheck-parity.yml',
  'windows-wsl-e2e.yml',
  'zcode-credential-contract.yml'
]

// GitHub's runner label to the Blacksmith one that stands in for it. A label with no entry
// (Intel macOS, Windows on ARM) has no Blacksmith runner and stays on GitHub's.
export const BLACKSMITH = {
  'ubuntu-slim': 'blacksmith-2vcpu-ubuntu-2404',
  'ubuntu-latest': 'blacksmith-4vcpu-ubuntu-2404',
  'ubuntu-24.04': 'blacksmith-4vcpu-ubuntu-2404',
  'ubuntu-22.04': 'blacksmith-4vcpu-ubuntu-2204',
  'ubuntu-24.04-arm': 'blacksmith-4vcpu-ubuntu-2404-arm',
  'windows-latest': 'blacksmith-4vcpu-windows-2025',
  'windows-2025': 'blacksmith-4vcpu-windows-2025',
  'windows-2022': 'blacksmith-4vcpu-windows-2025',
  'macos-latest': 'blacksmith-6vcpu-macos-15',
  'macos-15': 'blacksmith-6vcpu-macos-15'
}

// Where a job differs: another Blacksmith runner for a label, or null for GitHub's (null for
// the whole job keeps every label there).
export const JOB_RUNNERS = {
  // Blacksmith's ARM image lacks the libraries Chromium loads.
  'pr.yml': { preflight: { 'ubuntu-24.04-arm': 'blacksmith-4vcpu-ubuntu-2404' } },
  // Nine test files fail on Blacksmith's Linux images: bash prints a sudo hint there, and file swaps go unseen.
  'unit-tests.yml': { test: null },
  // Blacksmith's macOS image has a newer Rust, whose Clippy rejects upstream's code.
  'rust-native.yml': { rust: { 'macos-15': null } },
  // Its cleanup finds its folder still in use on Blacksmith's Windows runners (2 runs of 3).
  'pi-provider-runtime.yml': { runtime: { 'windows-latest': null } },
  // WSL does not start on Blacksmith's Windows runners.
  'windows-wsl-e2e.yml': { 'wsl-terminal': null }
}

export const poolJobKey = (file, job) => `${file.replace(/\.ya?ml$/, '')}-${job}`

const IN_FORK = `github.repository == '${POOL_REPOSITORY}'`
// Why each term: the pool is for the organisation's own people and code. Anyone can open a pull
// request between two branches of a public repository, hence the list of authors: the event
// calls a member whose membership is private a contributor, like upstream's.
const TRUSTED = [
  "github.event.sender.type == 'User'",
  `(github.event_name == 'push' || github.event_name == 'workflow_dispatch' || (github.event_name == 'pull_request' && github.event.pull_request.user.type == 'User' && contains(format(',{0},', vars.CI_POOL_AUTHORS), format(',{0},', github.event.pull_request.user.login)) && github.event.pull_request.head.repo.full_name == github.repository))`
].join(' && ')

export function poolCondition(key) {
  return `${TRUSTED} && vars.CI_POOL_OFF != 'all' && !contains(format(',{0},', vars.CI_POOL_OFF), ',${key},')`
}

const NAMES_POOL = new RegExp(POOL_LABEL, 'i')
const BLACKSMITH_ON = "vars.CI_BLACKSMITH_OFF != 'all'"

function upstreamOperand(value) {
  if (NAMES_POOL.test(value)) {
    throw new Error(`upstream's runner names the pool: ${value}`)
  }
  const expression = /^\$\{\{\s*(.+?)\s*\}\}$/.exec(value)
  if (expression) {
    return `(${expression[1]})`
  }
  if (!/^[A-Za-z0-9._-]+$/.test(value)) {
    throw new Error(`cannot wrap this runs-on value: ${value}`)
  }
  return `'${value}'`
}

const labelOf = (operand) => /^'([^']+)'$/.exec(operand)?.[1]

function blacksmithOperand(file, job, operand) {
  const own = JOB_RUNNERS[file]?.[job]
  if (own === null) {
    return null
  }
  const runners = Object.fromEntries(
    Object.entries({ ...BLACKSMITH, ...own }).filter(([, runner]) => runner)
  )
  const label = labelOf(operand)
  if (label) {
    return runners[label] ? `'${runners[label]}'` : null
  }
  return `(fromJSON('${JSON.stringify(runners)}')[${operand}] || ${operand})`
}

export function forkRunsOn(file, job, upstreamValue) {
  const operand = upstreamOperand(upstreamValue)
  const pool = (POOL_JOBS[file] ?? []).includes(job)
  // Why: the pool is Linux only, and a matrix can hold macOS and Windows legs.
  if (
    pool &&
    !(labelOf(operand) ?? (/\bmatrix\b/.test(operand) ? '' : 'ubuntu')).startsWith('ubuntu')
  ) {
    throw new Error(`job ${job} cannot use the pool: its runner is ${upstreamValue}`)
  }
  const hosted = blacksmithOperand(file, job, operand)
  const choices = []
  if (pool) {
    choices.push(`${poolCondition(poolJobKey(file, job))} && '${POOL_LABEL}'`)
  }
  if (hosted) {
    choices.push(`${BLACKSMITH_ON} && ${hosted}`)
  }
  if (choices.length === 0) {
    return upstreamValue
  }
  return `\${{ ${IN_FORK} && (${choices.join(' || ')}) || ${operand} }}`
}

const PREFIX = `\${{ ${IN_FORK} && (`

function closingBracket(text, open) {
  let depth = 0
  let quoted = false
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]
    if (char === "'") {
      quoted = !quoted
    } else if (!quoted && char === '(') {
      depth += 1
    } else if (!quoted && char === ')') {
      depth -= 1
      if (depth === 0) {
        return index
      }
    }
  }
  return -1
}

export function upstreamRunsOn(job, value) {
  if (!value.startsWith(PREFIX)) {
    return value
  }
  const close = closingBracket(value, PREFIX.length - 1)
  const tail = close === -1 ? null : /^ \|\| (.+) \}\}$/.exec(value.slice(close + 1))
  if (!tail) {
    throw new Error(`cannot read upstream's runner for job ${job} from: ${value}`)
  }
  return labelOf(tail[1]) ?? `\${{ ${tail[1].slice(1, -1)} }}`
}

// Rewrites the `runs-on` line of every job in a moved file, and of none other.
export function applyRunners(file, source) {
  const moved = MOVED_FILES.includes(file)
  const lines = source.split('\n')
  const pending = new Set(POOL_JOBS[file] ?? [])
  let job = null
  for (let index = 0; index < lines.length; index += 1) {
    const header = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(lines[index])
    if (header) {
      job = header[1]
      continue
    }
    const runsOn = /^( {4}runs-on: )(.+)$/.exec(lines[index])
    if (!runsOn) {
      continue
    }
    const upstream = upstreamRunsOn(job, runsOn[2])
    pending.delete(job)
    lines[index] = runsOn[1] + (moved ? forkRunsOn(file, job, upstream) : upstream)
  }
  if (pending.size > 0) {
    throw new Error(`no runs-on line for job(s) ${[...pending].join(', ')}`)
  }
  return lines.join('\n')
}

// Any string with an expression that mentions the secrets context, whatever its case or form.
// Why the whole string: an expression can hold braces of its own, as in format('{0}', secrets.X).
function readsSecret(value) {
  if (typeof value === 'string') {
    return /\bsecrets\s*[.[]/i.test(value) || (value.includes('${{') && /\bsecrets\b/i.test(value))
  }
  return value !== null && typeof value === 'object' && Object.values(value).some(readsSecret)
}

const grantsWrite = (permissions) =>
  permissions !== undefined &&
  (typeof permissions === 'string'
    ? permissions !== 'read-all'
    : Object.values(permissions).includes('write'))

// What must hold for the pool to stay a place for trusted, unprivileged jobs.
export function poolViolations(file, source) {
  const violations = []
  const listed = new Set(POOL_JOBS[file] ?? [])
  try {
    if (applyRunners(file, source) !== source) {
      violations.push(`${file}: a runs-on line is not the generated one; run --write`)
    }
  } catch (error) {
    violations.push(`${file}: ${error.message}`)
  }
  const workflow = parse(source)
  for (const [job, definition] of Object.entries(workflow.jobs ?? {})) {
    const text = JSON.stringify(definition)
    if (!listed.has(job)) {
      if (NAMES_POOL.test(text)) {
        violations.push(`${file}: job ${job} names ${POOL_LABEL} but is not in POOL_JOBS`)
      }
      continue
    }
    if (readsSecret(definition) || readsSecret(workflow.env) || definition.secrets !== undefined) {
      violations.push(`${file}: pool job ${job} reads a secret`)
    }
    if (workflow.permissions === undefined || grantsWrite(workflow.permissions)) {
      violations.push(`${file}: pool job ${job} runs under workflow permissions that can write`)
    }
    if (grantsWrite(definition.permissions)) {
      violations.push(`${file}: pool job ${job} asks for a token that can write`)
    }
  }
  return violations
}

export function workflowFiles() {
  return readdirSync(WORKFLOW_DIRECTORY).filter((name) => /\.ya?ml$/.test(name))
}

const readWorkflow = (file) => readFileSync(new URL(file, WORKFLOW_DIRECTORY), 'utf8')

// Why: an entry that upstream renamed away would stop applying in silence.
export function listViolations() {
  const violations = []
  const files = new Set(workflowFiles())
  const runners = [
    ...Object.values(BLACKSMITH),
    ...Object.values(JOB_RUNNERS).flatMap(Object.values)
  ]
  if (NAMES_POOL.test(JSON.stringify(runners))) {
    violations.push(
      `BLACKSMITH or JOB_RUNNERS names ${POOL_LABEL}; only POOL_JOBS may send a job there`
    )
  }
  for (const file of MOVED_FILES) {
    if (!files.has(file)) {
      violations.push(`${file}: in MOVED_FILES but not in .github/workflows`)
    }
  }
  for (const file of new Set([...Object.keys(POOL_JOBS), ...Object.keys(JOB_RUNNERS)])) {
    if (!MOVED_FILES.includes(file)) {
      violations.push(`${file}: has jobs listed but is not in MOVED_FILES`)
    }
  }
  for (const [file, jobs] of Object.entries(JOB_RUNNERS)) {
    const workflow = files.has(file) ? parse(readWorkflow(file)) : { jobs: {} }
    for (const [job, own] of Object.entries(jobs)) {
      const definition = workflow.jobs[job]
      if (!definition) {
        violations.push(`${file}: JOB_RUNNERS names job ${job}, which is not there`)
        continue
      }
      const upstream =
        upstreamRunsOn(job, definition['runs-on']) + JSON.stringify(definition.strategy)
      for (const label of Object.keys(own ?? {})) {
        if (!upstream.includes(label)) {
          violations.push(
            `${file}: JOB_RUNNERS names ${label} for job ${job}, which does not use it`
          )
        }
      }
    }
  }
  return violations
}

function main(argv) {
  const violations = listViolations()
  for (const file of workflowFiles()) {
    let source = readWorkflow(file)
    if (argv.includes('--write')) {
      try {
        const next = applyRunners(file, source)
        if (next !== source) {
          writeFileSync(new URL(file, WORKFLOW_DIRECTORY), next)
          source = next
          console.log(`rewrote ${file}`)
        }
      } catch {
        // Reported with the file's other violations below.
      }
    }
    violations.push(...poolViolations(file, source))
  }
  for (const violation of violations) {
    console.error(violation)
  }
  process.exitCode = violations.length > 0 ? 1 : 0
}

// Why realpath: called through a symlinked path, a plain comparison would skip the run in silence.
if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  main(process.argv.slice(2))
}
