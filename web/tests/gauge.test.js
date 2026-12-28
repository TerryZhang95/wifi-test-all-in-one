import test from 'node:test'
import assert from 'node:assert/strict'
import { gaugeMax } from '../src/gauge.js'

test('start at 1000 Mbps and expand only when the speed exceeds the scale', () => {
  assert.equal(gaugeMax(undefined, null), 1000)
  assert.equal(gaugeMax(1000, 1000), 1000)
  assert.equal(gaugeMax(1000, 1001), 2000)
  assert.equal(gaugeMax(2000, 3200), 5000)
  assert.equal(gaugeMax(5000, 8100, 12000), 20000)
})

test('retain the same linear scale on a speed drop or phase change', () => {
  assert.equal(gaugeMax(5000, 200), 5000)
  assert.equal(gaugeMax(5000, null, 4000), 5000)
  assert.equal(gaugeMax(), 1000)
})
