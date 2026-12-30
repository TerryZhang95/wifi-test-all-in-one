import assert from 'node:assert/strict'
import test from 'node:test'
import { capabilities, initialInterface } from '../src/platform.js'

test('Linux has desktop controls and radio readings without Bonjour', () => {
  assert.deepEqual(capabilities('linux'), {
    mobile: false, windows: false, linux: true, radio: true, discovery: false,
  })
  assert.equal(capabilities().discovery, true)
  assert.equal(capabilities('windows').radio, true)
  for (const platform of ['android', 'ios']) {
    assert.equal(capabilities(platform).mobile, true)
    assert.equal(capabilities(platform).radio, false)
  }
})

test('Linux requires explicit LAN selection, even when loopback is missing', () => {
  const lan = { address: '192.168.0.1' }
  const local = { address: '127.0.0.1' }
  assert.equal(initialInterface('linux', [lan, local]), local)
  assert.equal(initialInterface('linux', [lan]), undefined)
  assert.equal(initialInterface('darwin', [local, lan]), lan)
  assert.equal(initialInterface('windows', [local]), local)
})
