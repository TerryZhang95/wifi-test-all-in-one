import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspectMacPackage } from '../packaging/inspect.mjs'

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
  return { version: number + (dirty ? '.dirty' : ''), revision }
}

function checkIdentity(current) {
  if (!/^\d+\.\d+\.\d+$/.test(current.version) || !/^[0-9a-f]{40}$/.test(current.revision)) {
    throw new Error('Packaging requires a clean Git checkout with history through the version baseline.')
  }
}

export function checkPackage(current, built) {
  checkIdentity(current)
  if (current.revision !== built.revision || current.version !== built.version) {
    throw new Error('The source changed during the build. Rebuild from one commit.')
  }
}

// Two branch tips can have the same first-parent count. Keep their packages apart.
export function recordInstallers(output, build, files, inspect = inspectMacPackage) {
  checkIdentity(build)
  const prefix = 'WiFi-Test-' + build.version
  const names = files.map(file => basename(file))
  const arm = prefix + '-macOS-arm64.pkg'
  const universal = prefix + '-macOS-universal.pkg'
  const windows = prefix + '-Windows-x64-Setup.exe'
  const native = names.length === 1 && names[0] === arm
  const legacy = names.length === 2 && names[0] === universal && names[1] === windows
  if (!native && !legacy) throw new Error('Expected installer names and version for this build.')
  const metadata = native ? { iperf3: inspect(files[0], build) } : {}
  const dir = resolve(output, build.revision)
  mkdirSync(dir, { recursive: true })
  const sha256 = {}
  for (const source of files) {
    const name = basename(source)
    const target = resolve(dir, name)
    copyFileSync(source, target)
    sha256[name] = createHash('sha256').update(readFileSync(target)).digest('hex')
  }
  writeFileSync(resolve(dir, 'build.json'), JSON.stringify({ ...build, ...metadata, sha256 }, null, 2) + '\n')
  const sums = Object.entries(sha256).map(([name, digest]) => digest + '  ' + name + '\n')
  writeFileSync(resolve(dir, 'WiFi-Test-' + build.version + '-SHA256SUMS.txt'), sums.join(''))
  return dir
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const build = identify()
  const arg = process.argv[2]
  if (arg === '--write') writeFileSync(manifest, JSON.stringify(build) + '\n')
  else if (arg === '--check' || arg === '--record') {
    checkPackage(build, JSON.parse(readFileSync(manifest, 'utf8')))
    if (arg === '--record') {
      const [revision, ...files] = process.argv.slice(3)
      if (revision !== build.revision) throw new Error('The checkout moved during packaging.')
      const dir = recordInstallers(resolve(root, 'bin/installers'), build, files)
      console.log(dir)
    }
  } else if (arg) throw new Error('Usage: node tools/version.mjs [--write|--check|--record REVISION PKG [EXE]]')
  if (arg !== '--record') console.log(build.version)
}
