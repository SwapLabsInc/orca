import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const source = process.argv[2]
if (!source) {
  throw new Error('Usage: pnpm build:nodia <path-to-prepared-nodia-checkout>')
}

execFileSync(process.execPath, [resolve(source, 'build.mjs'), resolve('dist/nodia')], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODIA_IMAGE_STEPS: execFileSync(
      process.execPath,
      [
        '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
        fileURLToPath(new URL('./nodia-runtime.mjs', import.meta.url))
      ],
      { encoding: 'utf8' }
    )
  }
})
