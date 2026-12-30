import assert from 'node:assert/strict'
import test from 'node:test'
import { canTimeline, pairSamples, wifiAt, wifiSeries } from '../src/wifi-series.js'

const at = seconds => new Date(Date.UTC(2026, 10, 1) + 1000 * seconds).toISOString()
const task = { spec: { direction: 'both', duration: 5 }, startedAt: at(0), savedAt: at(30) }
const rate = (t, start, mbps, direction = 'download', run = 1) =>
  ({ run, direction, start, end: start + 1, mbps, startAt: at(t), endAt: at(t + 1) })
const signal = (t, wifi, direction = 'download', run = 1, phase = 'running') =>
  ({ at: at(t), run, direction, phase, wifi })
const find = (data, key) => data.segments.filter(s => s.metric === key)
const points = (data, key) => find(data, key).flatMap(s => s.points)

test('RFC3339Nano boundaries and offsets match exactly, with no rounding into adjacent intervals', () => {
  const boundary = '2026-11-01T00:00:01.000000001Z'
  const a = { ...rate(0, 0, 0), endAt: boundary }
  const b = { ...rate(1, 1, 3.14159), startAt: boundary }
  const s1 = signal(1, { rssi: -71 })
  const s2 = { ...signal(1, { rssi: -60 }), at: '2026-11-01T08:00:01.000000001+08:00' }
  const end = signal(2, { rssi: -55 })
  const record = { ...task, samples: [b, a], wifiSamples: [s2, end, s1] }
  const rows = pairSamples(record)
  assert.deepEqual(rows.map(r => r.sample), [a, b, null])
  assert.deepEqual(rows.map(r => r.wifiSample), [s1, s2, end])
  assert.equal(rows[0].sample, a)
  assert.equal(rows[1].wifiSample, s2)
  assert.equal(record.samples[0], b)
  const data = wifiSeries(record, 'timeline')
  assert.equal(points(data, 'download')[1].from, 1.000000001)
  assert.deepEqual(points(data, 'rssi').map(p => p.from), [1, 1.000000001, 2])
})

test('matching keeps raw samples, requires run, direction and running phase, and excludes ambiguous intervals', () => {
  const s = rate(1, 0, 5)
  const first = signal(1.1, { rssi: -72, snr: 0 })
  const last = signal(1.8, { noise: -96 })
  const excluded = [
    signal(1.2, {}, 'upload'), signal(1.3, {}, 'download', 2),
    ...['warmup', 'pause', 'latency', 'starting', 'cancelled', 'complete', ''].map(phase =>
      signal(1.5, {}, 'download', 1, phase)),
  ]
  const record = { ...task, samples: [s], wifiSamples: [last, ...excluded, first] }
  const rows = pairSamples(record)
  assert.equal(rows.length, excluded.length + 2)
  assert.deepEqual(rows.filter(r => !r.sample).map(r => r.wifiSample), excluded)
  assert.deepEqual(rows.filter(r => r.sample).map(r => r.wifiSample), [first, last])
  const p = points(wifiSeries(record, 'comparison', 1), 'download')[0]
  assert.equal(wifiAt(p, 0), first.wifi)
  assert.equal(wifiAt(p), last.wifi)
  assert.equal(wifiAt(p, .9).rssi, undefined)
  const ambiguous = pairSamples({ samples: [s, { ...s }], wifiSamples: [first] })
  assert.equal(ambiguous.length, 3)
  assert.ok(ambiguous.every(r => !r.sample || !r.wifiSample))
})

test('comparison uses the selected run, each direction starts at zero, missing values and intervals break lines', () => {
  const record = {
    ...task,
    samples: [rate(11, 0, 9, 'upload'), rate(1, 0, 0), rate(2, 1, 3), rate(3, 2, 4),
      rate(5, 4, 5), rate(18, 0, 42, 'download', 2)],
    wifiSamples: [signal(1.8, { rssi: -40, noise: -92 }), signal(2.5, { snr: 0 }),
      signal(3.2, { rssi: -44 }), signal(11.5, { rssi: -70 }, 'upload'),
      signal(18.5, { txRate: 1729.125 }, 'download', 2)],
  }
  const a = wifiSeries(record, 'comparison', 1)
  assert.equal(a.seconds, 5)
  assert.equal(find(a, 'download').length, 2)
  assert.equal(points(a, 'download')[0].value, 0)
  assert.equal(points(a, 'upload')[0].from, 0)
  assert.deepEqual(find(a, 'rssi').map(s => [s.direction, s.points[0].from, s.points[0].value]),
    [['download', .8, -40], ['download', 2.2, -44], ['upload', .5, -70]])
  assert.equal(points(a, 'snr')[0].value, 0)
  assert.equal(wifiAt(points(a, 'download').at(-1), 4.8), undefined)
  assert.equal(points(a, 'txRate').length, 0)
  const b = wifiSeries(record, 'comparison', 2)
  assert.deepEqual(points(b, 'txRate').map(p => p.value), [1729.125])
  assert.equal(points(b, 'download')[0].value, 42)
  assert.equal(points(b, 'upload').length, 0)
})

test('timeline preserves the whole task including gaps, non-running raw signals, and repeated directions across runs', () => {
  const record = { ...task,
    samples: [rate(6, 0, 100), rate(7, 1, 99), rate(10, 0, 90, 'upload'), rate(20, 0, 500, 'download', 2)],
    wifiSamples: [
      signal(4, { rssi: -51 }, '', 1, 'latency'), signal(5, { rssi: -52 }, 'download', 1, 'warmup'),
      signal(6.25, { rssi: -53 }), signal(10.75, { rssi: -61 }, 'upload'),
      signal(12, { rssi: -62 }, '', 1, 'pause'), signal(13, { rssi: -63 }, '', 1, 'pause'),
      signal(20.25, { rssi: -72 }, 'download', 2),
    ] }
  assert.equal(canTimeline(record), true)
  const t = wifiSeries(record, 'timeline', 1)
  assert.equal(t.seconds, 30)
  assert.deepEqual(points(t, 'download').map(p => p.from), [6, 7, 20])
  assert.deepEqual(points(t, 'upload').map(p => p.to), [11])
  assert.deepEqual(points(t, 'rssi').map(p => p.from), [4, 5, 6.25, 10.75, 12, 13, 20.25])
  assert.deepEqual(t.phases.map(p => [p.phase, p.from, p.to]), [
    ['latency', 4, 5], ['warmup', 5, 6], ['running', 6, 8], ['running', 10, 11],
    ['pause', 12, 13], ['running', 20, 21],
  ])
  assert.equal(wifiAt(points(t, 'download')[1]), undefined)
  const live = wifiSeries({ ...record, savedAt: undefined }, 'timeline')
  assert.equal(live.seconds, 21)
})

test('legacy and invalid times never acquire synthetic matches; early cancellation can still have a timeline', () => {
  const old = { ...task, samples: [{ ...rate(1, 0, 12), startAt: undefined, endAt: undefined }],
    wifiSamples: [{ at: at(1.2), wifi: { rssi: -55 } }] }
  assert.equal(canTimeline(old), false)
  assert.equal(pairSamples(old).length, 2)
  assert.equal(wifiSeries(old, 'timeline').segments.length, 0)
  const comparison = wifiSeries(old, 'comparison')
  assert.equal(points(comparison, 'download')[0].value, 12)
  assert.equal(points(comparison, 'rssi').length, 0)
  assert.equal(canTimeline({ ...task, timeline: true }), true)
  for (const startAt of [at(3), 'invalid', '2026-02-30T12:34:56Z', '0001-01-01T00:00:00Z', '2026-11-01T00:00:00']) {
    const invalid = { ...task, samples: [{ ...rate(1, 0, 12), startAt }], wifiSamples: [signal(1.5, {})] }
    assert.ok(pairSamples(invalid).every(row => !row.sample || !row.wifiSample))
  }
})
