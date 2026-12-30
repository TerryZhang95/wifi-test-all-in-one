import test from 'node:test'
import assert from 'node:assert/strict'
import { overlay, plot } from '../src/chart.js'

const spec = { direction: 'both', duration: 5, warmup: 1, runs: 3 }
const first = { direction: 'download', run: 1, start: 0, end: 1, mbps: 100 }
test('group intervals by direction and run, omit gaps and ignore replayed points', () => {
  const { seconds, segments, ceiling } = plot(spec, [first, first, { ...first, run: 2 },
    { ...first, start: 3, end: 4, mbps: 8526 }, { ...first, direction: 'upload', mbps: 0 }], 1)
  assert.equal(seconds, 10)
  assert.ok(ceiling >= 8526)
  assert.deepEqual(segments.map(s => s.points.map(p => p.from)), [[0], [3], [5]])
  assert.equal(segments[2].points[0].mbps, 0)
})

test('missing measurements never become zero and HTTP final intervals can exceed duration', () => {
  const { seconds, segments } = plot(spec, [{ ...first, mbps: null }, { ...first, end: 5.5 }], 1)
  assert.equal(seconds, 10.5)
  assert.equal(segments[0].points.length, 1)
  assert.equal(plot(spec, [], 1).segments.length, 0)
})

test('overlay aligns the selected direction and run, keeping gaps and stable legend colors', () => {
  const upload = { ...first, direction: 'upload', run: 2, mbps: 4 }
  const records = [
    { spec, samples: [first, upload, { ...upload, start: 2, end: 3 }] },
    { spec, samples: [first] },
    { spec, samples: [{ ...upload, mbps: 6 }] },
    { spec, samples: [{ ...upload, mbps: 8 }] },
  ]
  const { segments, seconds, ceiling } = overlay(records, 'upload', 2)
  assert.deepEqual(segments.map(s => s.index), [0, 0, 2, 3])
  assert.deepEqual(segments.map(s => s.points[0].from), [0, 2, 0, 0])
  assert.equal(seconds, 5)
  assert.ok(ceiling >= 8 && ceiling < 100)
})
