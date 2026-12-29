import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkPackage, identify } from '../../tools/version.mjs'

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
  assert.equal(before.version, '0.1.1+g' + base.commit.slice(0, 12))
  assert.deepEqual(before, current())
  git('switch', '-qc', 'feature')
  commit('one')
  const first = current()
  assert.match(first.version, /^0\.1\.2\+g/)
  commit('two')
  assert.match(current().version, /^0\.1\.3\+g/)
  git('switch', '-q', 'main')
  git('merge', '--no-ff', '-qm', 'merge', 'feature')
  const merged = current()
  assert.match(merged.version, /^0\.1\.2\+g/)
  assert.notEqual(merged.version, first.version)
  assert.equal(merged.revision, git('rev-parse', 'HEAD'))
  checkPackage(merged, merged)
  assert.throws(() => checkPackage(merged, first), /changed/)
  const unknown = identify(dir, { ...base, commit: '0'.repeat(40) })
  assert.match(unknown.version, /^dev\+g/)
  assert.throws(() => checkPackage(unknown, unknown), /clean Git/)
  writeFileSync(join(dir, 'untracked'), 'local changes')
  assert.equal(current().version, merged.version + '.dirty')
  assert.throws(() => checkPackage(current(), current()), /clean Git/)
})
