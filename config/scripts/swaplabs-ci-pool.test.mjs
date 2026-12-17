import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  POOL_JOBS,
  WORKFLOW_DIRECTORY,
  applyRunners,
  listViolations,
  poolViolations,
  workflowFiles
} from './swaplabs-ci-pool.mjs'

// LOCAL: the self-hosted runners are for trusted, unprivileged jobs only.
describe('self-hosted pool jobs', () => {
  it('reach the pool only through the guarded line, with no secret and no write token', () => {
    const violations = workflowFiles().flatMap((file) =>
      poolViolations(file, readFileSync(new URL(file, WORKFLOW_DIRECTORY), 'utf8'))
    )
    expect([...listViolations(), ...violations]).toEqual([])
  })

  it('refuses an unlisted job on the pool and a listed one that holds a secret or a write token', () => {
    const generated = applyRunners(
      'pr.yml',
      [
        'permissions:',
        '  contents: read',
        'jobs:',
        ...POOL_JOBS['pr.yml'].flatMap((job) => [`  ${job}:`, '    runs-on: ubuntu-slim'])
      ].join('\n')
    )
    // Lines added by hand after the generator ran, as a bad edit would.
    const workflow = (extra) => [generated, ...extra].join('\n')
    expect(poolViolations('pr.yml', workflow([]))).toEqual([])
    expect(
      poolViolations('pr.yml', workflow(['  other:', '    runs-on: swaplabs-ci-trusted']))
    ).toHaveLength(2)
    expect(
      poolViolations('pr.yml', workflow(['    env:', '      TOKEN: ${{ secrets.TOKEN }}']))
    ).toHaveLength(1)
    expect(
      poolViolations('pr.yml', workflow(['    permissions:', '      contents: write']))
    ).toHaveLength(1)
    expect(
      poolViolations('pr.yml', workflow([]).replace(/&& 'swaplabs-ci-trusted'/, "&& 'x'"))
    ).not.toEqual([])
    // Runner labels and context names match whatever their case.
    expect(
      poolViolations('pr.yml', workflow(['  other:', '    runs-on: SwapLabs-CI-Trusted']))
    ).toHaveLength(2)
    expect(
      poolViolations('pr.yml', `env:\n  ALL: \${{ toJSON(Secrets) }}\n${workflow([])}`)
    ).toHaveLength(12)
    expect(
      poolViolations(
        'pr.yml',
        workflow(['    env:', "      AUTH: ${{ format('Bearer {0}', secrets.TOKEN) }}"])
      )
    ).toHaveLength(1)
    // A fallback that is the pool itself would take every run there, outside ones too.
    expect(
      poolViolations(
        'pr.yml',
        workflow([]).replace("|| 'ubuntu-slim' }}", "|| 'swaplabs-ci-trusted' }}")
      )
    ).toHaveLength(1)
  })
})
