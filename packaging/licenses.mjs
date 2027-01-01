import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Use the same inputs for staging and verifying the expanded installer.
export function licenseFiles(goRoot) {
  let goLicense = join(goRoot, 'LICENSE')
  // Homebrew moves the license one level above its libexec directory.
  if (!existsSync(goLicense) && basename(goRoot) === 'libexec') {
    goLicense = join(goRoot, '..', 'LICENSE')
  }
  return {
    'WiFi-Test-LICENSE.txt': new URL('../LICENSE', import.meta.url),
    'Go-LICENSE.txt': goLicense,
    'uqr-LICENSE.txt': new URL('../web/node_modules/uqr/LICENSE', import.meta.url),
    'Preact-LICENSE.txt': new URL('../web/node_modules/preact/LICENSE', import.meta.url),
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const goRoot = execFileSync('go', ['env', 'GOROOT'], { encoding: 'utf8' }).trim()
  for (const [name, source] of Object.entries(licenseFiles(goRoot))) {
    writeFileSync(join(process.argv[2], name), readFileSync(source), { mode: 0o644 })
  }
}
