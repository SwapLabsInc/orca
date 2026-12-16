import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { parse } from 'yaml'

// LOCAL: which CI jobs run on the organisation's self-hosted runners, and the one `runs-on`
// line each of them carries. Why a script: upstream owns these workflow files, so a sync
// takes upstream's line and `--write` puts the fork's back (docs/reference/swaplabs-ci-pool.md).

export const POOL_LABEL = 'swaplabs-ci-trusted'
export const POOL_REPOSITORY = 'SwapLabsInc/orca'
export const WORKFLOW_DIRECTORY = new URL('../../.github/workflows/', import.meta.url)

// A job's key is its workflow file's name and its id; CI_POOL_OFF names keys.
// Why pr.yml only: more workflow files that differ from `main` time out GitHub's check on fork releases (orca#188).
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
    'verify'
  ]
}

export const poolJobKey = (file, job) => `${file.replace(/\.ya?ml$/, '')}-${job}`

// Why each term: the pool is for the organisation's own people and code. Anyone can open a pull
// request between two branches of a public repository, hence the list of authors: the event
// calls a member whose membership is private a contributor, like upstream's. A pull request
// from a fork runs its own copy of this line: the approval setting holds that one.
const TRUSTED = [
  `github.repository == '${POOL_REPOSITORY}'`,
  "github.event.sender.type == 'User'",
  `(github.event_name == 'push' || github.event_name == 'workflow_dispatch' || (github.event_name == 'pull_request' && github.event.pull_request.user.type == 'User' && contains(format(',{0},', vars.CI_POOL_AUTHORS), format(',{0},', github.event.pull_request.user.login)) && github.event.pull_request.head.repo.full_name == github.repository))`
].join(' && ')

export function poolCondition(key) {
  return `${TRUSTED} && vars.CI_POOL_OFF != 'all' && !contains(format(',{0},', vars.CI_POOL_OFF), ',${key},')`
}

const NAMES_POOL = new RegExp(POOL_LABEL, 'i')
const WRAPPED = new RegExp(`^\\$\\{\\{ .* && '${POOL_LABEL}' \\|\\| (.+) \\}\\}$`)

// The hosted runner upstream chose, as an expression operand.
function hostedOperand(value) {
  const wrapped = WRAPPED.exec(value)
  const operand = wrapped ? wrapped[1] : value
  if (NAMES_POOL.test(operand)) {
    throw new Error(`the fallback names the pool: ${value}`)
  }
  // A matrix can hold macOS and Windows legs, and the pool is Linux only.
  if (/\bmatrix\b/.test(operand)) {
    throw new Error(`cannot wrap a matrix runner: ${value}`)
  }
  if (wrapped) {
    return wrapped[1]
  }
  const expression = /^\$\{\{\s*(.+?)\s*\}\}$/.exec(value)
  if (expression) {
    return `(${expression[1]})`
  }
  if (!/^[A-Za-z0-9._-]+$/.test(value)) {
    throw new Error(`cannot wrap runs-on value: ${value}`)
  }
  return `'${value}'`
}

function upstreamRunsOn(value) {
  const operand = WRAPPED.exec(value)[1]
  const label = /^'([^']+)'$/.exec(operand)
  return label ? label[1] : `\${{ ${operand.slice(1, -1)} }}`
}

export function poolRunsOn(key, upstreamValue) {
  return `\${{ ${poolCondition(key)} && '${POOL_LABEL}' || ${hostedOperand(upstreamValue)} }}`
}

// Rewrites the `runs-on` line of each listed job and of none other.
export function applyPoolJobs(file, source) {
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
    if (pending.delete(job)) {
      lines[index] = runsOn[1] + poolRunsOn(poolJobKey(file, job), runsOn[2])
    } else if (WRAPPED.test(runsOn[2])) {
      // A job taken off the list gets upstream's line back.
      lines[index] = runsOn[1] + upstreamRunsOn(runsOn[2])
    }
  }
  if (pending.size > 0) {
    throw new Error(`${file}: no runs-on line for job(s) ${[...pending].join(', ')}`)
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
  if (listed.size > 0 && file !== 'pr.yml') {
    violations.push(`${file}: only pr.yml may have pool jobs, or fork releases fail (orca#188)`)
  }
  try {
    if (applyPoolJobs(file, source) !== source) {
      violations.push(`${file}: a runs-on line does not match POOL_JOBS; run --write`)
    }
  } catch (error) {
    violations.push(error.message)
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

function main(argv) {
  const write = argv.includes('--write')
  const violations = []
  for (const file of workflowFiles()) {
    const url = new URL(file, WORKFLOW_DIRECTORY)
    let source = readFileSync(url, 'utf8')
    if (write) {
      const next = applyPoolJobs(file, source)
      if (next !== source) {
        writeFileSync(url, next)
        source = next
        console.log(`rewrote ${file}`)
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
