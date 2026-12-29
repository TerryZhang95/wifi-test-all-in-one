import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The last main commit before automatic numbering represents 0.1.1.
const baseline = { commit: '63e8c2a39a701bf74bdee091a243584f53d07060', series: '0.1', patch: 1 }
const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = resolve(root, 'web/dist/build.json')

export function identify(dir = root, base = baseline) {
  const git = (...args) => execFileSync('git', args, {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
  let revision
  try {
    // An extracted source archive might live inside another checkout.
    if (git('rev-parse', '--show-prefix')) return { version: 'dev', revision: '' }
    revision = git('rev-parse', '--verify', 'HEAD')
  } catch {
    return { version: 'dev', revision: '' }
  }
  const history = git('rev-list', '--first-parent', revision).split('\n')
  const steps = history.indexOf(base.commit)
  const dirty = git('status', '--porcelain', '--untracked-files=normal') !== ''
  const number = steps < 0 ? 'dev' : base.series + '.' + (base.patch + steps)
  return { version: number + '+g' + revision.slice(0, 12) + (dirty ? '.dirty' : ''), revision }
}

export function checkPackage(current, built) {
  if (!/^\d+\.\d+\.\d+\+g[0-9a-f]{12}$/.test(current.version)) {
    throw new Error('Packaging requires a clean Git checkout with history through the version baseline.')
  }
  if (current.revision !== built.revision || current.version !== built.version) {
    throw new Error('The source changed during the build. Rebuild from one commit.')
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const build = identify()
  const arg = process.argv[2]
  if (arg === '--write') writeFileSync(manifest, JSON.stringify(build) + '\n')
  else if (arg === '--check') checkPackage(build, JSON.parse(readFileSync(manifest, 'utf8')))
  else if (arg) throw new Error('Usage: node tools/version.mjs [--write|--check]')
  console.log(build.version)
}
