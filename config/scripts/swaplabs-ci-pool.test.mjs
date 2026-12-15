import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  POOL_JOBS,
  WORKFLOW_DIRECTORY,
  applyPoolJobs,
  poolViolations,
  workflowFiles
} from './swaplabs-ci-pool.mjs'

// LOCAL: the self-hosted runners are for trusted, unprivileged jobs only.
describe('self-hosted pool jobs', () => {
  it('reach the pool only through the guarded line, with no secret and no write token', () => {
    const violations = workflowFiles().flatMap((file) =>
      poolViolations(file, readFileSync(new URL(file, WORKFLOW_DIRECTORY), 'utf8'))
    )
    expect(violations).toEqual([])
  })

  it('refuses an unlisted job on the pool and a listed one that holds a secret or a write token', () => {
    const [job] = POOL_JOBS['pr-description.yml']
    const workflow = (extra) =>
      applyPoolJobs(
        'pr-description.yml',
        [
          'permissions:',
          '  contents: read',
          'jobs:',
          `  ${job}:`,
          '    runs-on: ubuntu-slim',
          ...extra
        ].join('\n')
      )
    expect(poolViolations('pr-description.yml', workflow([]))).toEqual([])
    expect(
      poolViolations(
        'pr-description.yml',
        workflow(['  other:', '    runs-on: swaplabs-ci-trusted'])
      )
    ).toHaveLength(1)
    expect(
      poolViolations(
        'pr-description.yml',
        workflow(['    env:', '      TOKEN: ${{ secrets.TOKEN }}'])
      )
    ).toHaveLength(1)
    expect(
      poolViolations('pr-description.yml', workflow(['    permissions:', '      contents: write']))
    ).toHaveLength(1)
    expect(
      poolViolations(
        'pr-description.yml',
        workflow([]).replace(/&& 'swaplabs-ci-trusted'/, "&& 'x'")
      )
    ).not.toEqual([])
  })
})
