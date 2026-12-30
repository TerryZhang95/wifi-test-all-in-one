import test from 'node:test'
import assert from 'node:assert/strict'
import { overlay, plot, ratesAt } from '../src/chart.js'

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

test('native runs retain the download curve as upload starts from zero on the same time scale', () => {
  const download = [first, { ...first, start: 1, end: 2, mbps: 140 }]
  const upload = { ...first, direction: 'upload', mbps: 100 }
  const before = plot(spec, download, 1, true)
  const during = plot(spec, [...download, upload, upload, { ...upload, run: 2 }], 1, true)
  assert.equal(before.seconds, spec.duration)
  assert.equal(during.seconds, spec.duration)
  assert.equal(during.segments.length, 2)
  assert.deepEqual(during.segments[0], before.segments[0])
  assert.deepEqual(during.segments.map(s => [s.direction, s.points[0].from]), [['download', 0], ['upload', 0]])
  const points = during.segments.flatMap(s => s.points)
  assert.deepEqual(ratesAt(points, 0.5, during.seconds), { download: 100, upload: 100 })
  assert.deepEqual(ratesAt(points, 1, during.seconds), { download: 140 })
  assert.deepEqual(ratesAt(points, 2.5, during.seconds), {})
})

test('native readouts preserve gaps and zeroes and clip only the chart at the configured duration', () => {
  const up = { ...first, direction: 'upload', run: 3, mbps: 0 }
  const end = { ...up, start: 4, end: 5.002, mbps: 92 }
  const samples = [first, up, end, { ...up, start: 5.002, end: 5.01, mbps: 8000 }]
  const { seconds, segments, ceiling } = plot(spec, samples, 3, true)
  assert.equal(seconds, 5)
  assert.equal(segments.length, 2)
  assert.ok(ceiling >= 92 && ceiling < 8000)
  const points = segments.flatMap(s => s.points)
  assert.deepEqual(ratesAt(points, 0, seconds), { upload: 0 })
  assert.deepEqual(ratesAt(points, 3, seconds), {})
  assert.deepEqual(ratesAt(points, 5, seconds), { upload: 92 })
  assert.equal(end.end, 5.002)
  assert.equal(points.at(-1).to, 5)
  assert.deepEqual(plot({ ...spec, direction: 'upload' }, samples, 3, true).segments, segments)
  assert.equal(overlay([{ spec, samples }], 'upload', 3).seconds, 5)
})
