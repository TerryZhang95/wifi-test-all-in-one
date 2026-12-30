import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkGoBuild } from '../../packaging/inspect.mjs'
import { licenseFiles } from '../../packaging/licenses.mjs'
import { checkPackage, identify, recordInstallers } from '../../tools/version.mjs'

test('first-parent numbering, separate branch identities and package checks', t => {
  const dir = mkdtempSync(join(tmpdir(), 'wifi-version-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=empty-hooks', ...args],
    { cwd: dir, encoding: 'utf8' }).trim()
  assert.equal(identify(dir).version, 'dev')
  git('init', '-q', '-b', 'main')
  const commit = msg => git('commit', '-qm', msg, '--allow-empty')
  commit('base')
  const base = { commit: git('rev-parse', 'HEAD'), series: '0.1', patch: 1 }
  const current = () => identify(dir, base)
  const before = current()
  assert.equal(before.version, '0.1.1')
  assert.deepEqual(before, current())
  git('switch', '-qc', 'feature')
  commit('one')
  const first = current()
  assert.equal(first.version, '0.1.2')
  commit('two')
  assert.equal(current().version, '0.1.3')
  git('switch', '-q', 'main')
  git('merge', '--no-ff', '-qm', 'merge', 'feature')
  const merged = current()
  assert.equal(merged.version, '0.1.2')
  assert.equal(merged.version, first.version)
  assert.notEqual(merged.revision, first.revision)
  assert.equal(merged.revision, git('rev-parse', 'HEAD'))
  checkPackage(merged, merged)
  const abbreviated = { ...merged, revision: merged.revision.slice(0, 12) }
  assert.throws(() => checkPackage(abbreviated, abbreviated), /clean Git/)
  assert.throws(() => checkPackage(merged, first), /changed/)
  const unknown = identify(dir, { ...base, commit: '0'.repeat(40) })
  assert.equal(unknown.version, 'dev')
  assert.equal(unknown.revision, merged.revision)
  assert.throws(() => checkPackage(unknown, unknown), /clean Git/)
  writeFileSync(join(dir, 'untracked'), 'local changes')
  assert.equal(current().version, merged.version + '.dirty')
  assert.throws(() => checkPackage(current(), current()), /clean Git/)
})

test('reject an outdated compiler, wrong revision or dirty packaged launcher', () => {
  const version = 'go1.26.12'
  const revision = 'a'.repeat(40)
  const info = { GoVersion: version, Settings: [
    { Key: 'vcs.revision', Value: revision }, { Key: 'vcs.modified', Value: 'false' },
  ] }
  checkGoBuild(info, version, revision)
  assert.throws(() => checkGoBuild({ ...info, GoVersion: 'go1.26.2' }, version, revision), /toolchain/)
  assert.throws(() => checkGoBuild(info, version, 'b'.repeat(40)), /launcher revision/)
  checkGoBuild({ ...info, Settings: [] }, version, revision)
  const partial = { ...info, Settings: [{ Key: 'vcs', Value: 'git' }] }
  assert.throws(() => checkGoBuild(partial, version, revision), /launcher revision/)
  info.Settings[1].Value = 'true'
  assert.throws(() => checkGoBuild(info, version, revision), /modified checkout/)
})

test('use the selected Go license and support the Homebrew libexec layout', t => {
  const root = mkdtempSync(join(tmpdir(), 'wifi-go-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const libexec = join(root, 'libexec')
  mkdirSync(libexec)
  const license = dir => licenseFiles(dir)['Go-LICENSE.txt']
  writeFileSync(join(root, 'LICENSE'), 'package license')
  assert.equal(license(root), join(root, 'LICENSE'))
  assert.equal(license(libexec), join(root, 'LICENSE'))
  writeFileSync(join(libexec, 'LICENSE'), 'toolchain license')
  assert.equal(license(libexec), join(libexec, 'LICENSE'))
})

test('identical version numbers retain separate installer manifests and checksums', t => {
  const dir = mkdtempSync(join(tmpdir(), 'wifi-installers-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const name = 'WiFi-Test-0.1.2-macOS-arm64.pkg'
  const file = join(dir, name)
  const first = { version: '0.1.2', revision: 'a'.repeat(40) }
  const second = { ...first, revision: 'b'.repeat(40) }
  writeFileSync(file, 'abc')
  const iperf3 = { version: '3.22.2', sha256: '1'.repeat(64) }
  const inspect = (pkg, build) => {
    assert.equal(pkg, file)
    assert.equal(build.version, '0.1.2')
    return { goVersion: 'go1.26.12', iperf3 }
  }
  const a = recordInstallers(dir, first, [file], inspect)
  writeFileSync(file, 'different')
  const b = recordInstallers(dir, second, [file], inspect)
  assert.notEqual(a, b)
  assert.equal(readFileSync(join(a, name), 'utf8'), 'abc')
  assert.equal(readFileSync(join(b, name), 'utf8'), 'different')
  const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  assert.deepEqual(JSON.parse(readFileSync(join(a, 'build.json'))), { ...first, goVersion: 'go1.26.12', iperf3, sha256: { [name]: digest } })
  assert.equal(readFileSync(join(a, 'WiFi-Test-0.1.2-SHA256SUMS.txt'), 'utf8'), digest + '  ' + name + '\n')
})

test('reject missing, mixed or stale installers before writing a manifest', t => {
  const dir = mkdtempSync(join(tmpdir(), 'wifi-invalid-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const build = { version: '0.1.2', revision: 'a'.repeat(40) }
  const pkg = join(dir, 'WiFi-Test-0.1.2-macOS-arm64.pkg')
  const stale = join(dir, 'WiFi-Test-0.1.1-macOS-arm64.pkg')
  const win = join(dir, 'WiFi-Test-0.1.2-Windows-x64-Setup.exe')
  for (const files of [[], [stale], [win], [pkg, win], [pkg, pkg]]) {
    assert.throws(() => recordInstallers(dir, build, files), /installer names and version/)
  }
  const mismatch = () => { throw new Error('Unexpected app revision') }
  assert.throws(() => recordInstallers(dir, build, [pkg], mismatch), /Unexpected app revision/)
  assert.throws(() => readFileSync(join(dir, build.revision, 'build.json')), { code: 'ENOENT' })
})
