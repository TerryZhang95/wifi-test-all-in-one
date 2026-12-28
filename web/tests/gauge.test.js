import test from 'node:test'
import assert from 'node:assert/strict'
import { dialValue, gaugeMax } from '../src/gauge.js'

test('the fixed 2500 Mbps dial maps 1250 Mbps to half scale', () => {
  assert.equal(gaugeMax, 2500)
  assert.equal(dialValue(0), 0)
  assert.equal(dialValue(1250) / gaugeMax, 0.5)
})

test('the dial saturates at 2500 Mbps and falls immediately with speed', () => {
  assert.deepEqual([2500, 9100, 500].map(dialValue), [2500, 2500, 500])
})
