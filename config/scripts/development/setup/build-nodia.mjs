import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const source = process.argv[2]
if (!source) {
  throw new Error('Usage: pnpm build:nodia <path-to-prepared-nodia-checkout>')
}

execFileSync(process.execPath, [resolve(source, 'build.mjs'), resolve('dist/nodia')], {
  stdio: 'inherit'
})
