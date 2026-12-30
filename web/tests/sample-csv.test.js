import assert from 'node:assert/strict'
import test from 'node:test'
import { samplesCSV } from '../src/sample-csv.js'

const at = ms => new Date(Date.UTC(2026, 11, 30) + ms).toISOString()
const tag = { run: 1, direction: 'download' }
const sample = { ...tag, start: 0, end: 1, startAt: at(0), endAt: at(1000), mbps: 0, sender: false }
const radio = { ...tag, at: at(400), phase: 'running', wifi: { rssi: -52, snr: 0, txRate: 1441.25 } }
const task = { spec: { protocol: 'udp', address: '127.0.0.1' }, note: 'private', selfTest: true, samples: [sample] }

function read(record) {
  const [header, ...rows] = samplesCSV(record).trimEnd().split('\r\n')
  const keys = header.split(',')
  return rows.map(row => {
    const fields = row.split(',')
    assert.equal(fields.length, keys.length)
    return Object.fromEntries(keys.map((key, i) => [key, fields[i]]))
  })
}

test('CSV keeps zero, units, precise timestamps, link context and one-to-many source IDs', () => {
  const wifiSamples = [radio, { ...radio, at: at(650) }]
  const rows = read({ ...task, wifiSamples })
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map(r => r.interval_id), ['1', '1'])
  assert.deepEqual(rows.map(r => r.wifi_id), ['1', '2'])
  const r = rows[0]
  assert.equal(r.protocol, 'udp')
  assert.equal(r.path, 'Local Self-Test')
  assert.equal(r.mbps, '0')
  assert.equal(r.sender, 'false')
  assert.equal(r.rssi_dbm, '-52')
  assert.equal(r.noise_dbm, '')
  assert.equal(r.snr_db, '0')
  assert.equal(r.tx_rate_mbps, '1441.25')
  assert.equal(r.start_at, at(0))
  assert.equal(r.end_at, at(1000))
  assert.equal(r.wifi_at, at(400))
  assert.doesNotMatch(samplesCSV(task), /private|127\.0\.0\.1/)
})

test('CSV leaves intervals and independent phase readings unpaired on old or incomplete tests', () => {
  const rows = read({ ...task, samples: [{ ...sample, startAt: undefined, endAt: undefined }],
    wifiSamples: [{ at: at(300), wifi: { noise: -95 } }, { ...radio, phase: 'warmup' }] })
  assert.equal(rows.length, 3)
  const interval = rows.find(r => r.interval_id)
  assert.equal(interval.start_at, '')
  assert.equal(interval.wifi_at, '')
  assert.equal(interval.end_s, '1')
  assert.equal(rows.find(r => r.phase === 'warmup').mbps, '')
  assert.equal(rows.find(r => r.noise_dbm).direction, '')
  assert.equal(read({ ...task, samples: [] }).length, 0)
})

test('CSV encodes quotes, embedded newlines and text that looks like a formula', () => {
  const data = samplesCSV({ ...task, wifiSamples: [{ ...radio, wifi: { band: '5,"GHz"\n', phy: '=3+4' } }] })
  assert.ok(data.includes(`,'=3+4,"5,""GHz""\n",`))
})
