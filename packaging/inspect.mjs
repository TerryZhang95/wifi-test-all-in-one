import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { licenseFiles } from './licenses.mjs'

const run = (tool, ...args) => execFileSync(tool, args, {
  encoding: 'utf8', env: { ...process.env, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
}).trim()
const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex')

function expect(field, actual, expected) {
  if (actual !== expected) throw new Error('Unexpected ' + field + ': ' + actual + ' (expected ' + expected + ')')
}

export function checkGoBuild(info, version, revision) {
  expect('Go toolchain', info.GoVersion, version)
  const settings = new Map(info.Settings.map(({ Key, Value }) => [Key, Value]))
  // Go can omit all VCS fields in a linked worktree. The build also checks the launcher's own identity.
  if (!settings.has('vcs') && !settings.has('vcs.revision') && !settings.has('vcs.modified')) return
  expect('launcher revision', settings.get('vcs.revision'), revision)
  expect('modified checkout', settings.get('vcs.modified'), 'false')
}

// Inspect the actual payload without installing the app or running a supplied package.
export function inspectMacPackage(file, build) {
  const pin = JSON.parse(readFileSync(new URL('./iperf3.json', import.meta.url)))
  const dir = mkdtempSync(join(tmpdir(), 'wifi-inspect-'))
  try {
    const expanded = join(dir, 'expanded')
    run('pkgutil', '--expand-full', file, expanded)
    const component = join(expanded, 'server.pkg')
    const app = join(component, 'Payload', 'WiFi Test.app')
    const contents = join(app, 'Contents')
    const engine = join(contents, 'MacOS', 'iperf3')
    const launcher = join(contents, 'MacOS', 'WiFiTest')
    const readKey = key => run('plutil', '-extract', key, 'raw', '-o', '-', join(contents, 'Info.plist'))
    const xml = (path, expr) => run('xmllint', '--nonet', '--xpath', 'string(' + expr + ')', path)
    expect('installer architecture', xml(join(expanded, 'Distribution'), '//options/@hostArchitectures'), 'arm64')
    expect('package version', xml(join(component, 'PackageInfo'), '/pkg-info/@version'), build.version)
    expect('app version', readKey('CFBundleShortVersionString'), build.version)
    expect('bundle version', readKey('CFBundleVersion'), build.version)
    expect('app revision', readKey('WiFiTestCommit'), build.revision)
    expect('Chinese localization', readKey('CFBundleLocalizations.1'), 'zh-Hans')
    const localizedInfo = 'zh-Hans.lproj/InfoPlist.strings'
    expect('localized network prompt', sha256(join(contents, 'Resources', localizedInfo)),
      sha256(new URL(localizedInfo, import.meta.url)))
    run('plutil', '-lint', join(contents, 'Resources', localizedInfo))
    expect('application icon', readKey('CFBundleIconFile'), 'SampleGate.icns')
    const icon = join(contents, 'Resources', 'SampleGate.icns')
    expect('icon digest', sha256(icon), sha256(new URL('../assets/brand/SampleGate.icns', import.meta.url)))
    const iconset = join(dir, 'SampleGate.iconset')
    run('iconutil', '-c', 'iconset', icon, '-o', iconset)
    for (const size of [16, 32, 128, 256, 512]) {
      for (const suffix of ['', '@2x']) {
        const png = readFileSync(join(iconset, `icon_${size}x${size}${suffix}.png`))
        const pixels = size * (suffix ? 2 : 1)
        expect('icon width', png.readUInt32BE(16), pixels)
        expect('icon height', png.readUInt32BE(20), pixels)
      }
    }
    expect('engine version', readKey('WiFiTestIperfVersion'), pin.version)
    expect('license digest', sha256(join(contents, 'Resources', 'iperf3-LICENSE.txt')), pin.licenseSha256)
    run('codesign', '--verify', '--strict', engine)
    run('codesign', '--verify', '--strict', '--deep', app)
    for (const exe of [launcher, engine]) {
      expect('executable architecture', run('lipo', '-archs', exe), 'arm64')
      const libs = run('otool', '-L', exe).split('\n').slice(1)
      for (const line of libs) {
        if (!/^\s+\/(usr\/lib|System\/Library)\//.test(line)) throw new Error('External library: ' + line)
      }
    }
    const info = JSON.parse(execFileSync('go', ['version', '-m', '-json', launcher]))
    const toolchain = JSON.parse(execFileSync('go', ['env', '-json', 'GOVERSION', 'GOROOT']))
    checkGoBuild(info, toolchain.GOVERSION, build.revision)
    for (const [name, source] of Object.entries(licenseFiles(toolchain.GOROOT))) {
      expect(name, sha256(join(contents, 'Resources', name)), sha256(source))
    }
    return { goVersion: info.GoVersion, iperf3: { ...pin, sha256: sha256(engine) } }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
