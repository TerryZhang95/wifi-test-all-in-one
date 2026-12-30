import assert from 'node:assert/strict'
import test from 'node:test'
import { installWebViewSupport } from '../src/webview.js'

test('the Android compatibility layer fills missing APIs without replacing native ones', async () => {
  const host = { Array: { prototype: {} } }
  installWebViewSupport(host)
  assert.equal(host.globalThis, host)
  const { at, flatMap, findLastIndex } = host.Array.prototype
  assert.equal(at.call([1, 2], -1), 2)
  assert.equal(at.call([], -1), undefined)
  assert.deepEqual(flatMap.call([1, 2], v => [v, v + 1]), [1, 2, 2, 3])
  assert.equal(findLastIndex.call([1, 2, 3], n => n <= 2), 1)
  assert.equal(findLastIndex.call([], () => true), -1)
  assert.deepEqual(Object.keys(host.Array.prototype), [])
  const events = []
  host.queueMicrotask(() => events.push('render'))
  events.push('input')
  await Promise.resolve()
  assert.deepEqual(events, ['input', 'render'])

  const modern = { Array, queueMicrotask }
  const original = Array.prototype.at
  installWebViewSupport(modern)
  assert.equal(modern.queueMicrotask, queueMicrotask)
  assert.equal(modern.Array.prototype.at, original)
})
