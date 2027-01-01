import test from 'node:test'
import assert from 'node:assert/strict'
import { allHistoryIDs, historyFilters, historyPage, matchesFilters } from '../src/history.js'
import { comparable, comparisonIssues, defaults, localControl, reusableSettings } from '../src/native.js'
import { connectLink, qrPath, validEndpoint } from '../src/connect.js'
import { completedQuickTest, quickCSV } from '../src/quick-history.js'
import { samplesCSV } from '../src/sample-csv.js'
import { wifiSeries } from '../src/wifi-series.js'

const endpoint = { address: '192.0.2.17', port: 5201 }
const spec = { ...defaults, ...endpoint, role: 'client', direction: 'download' }
const result = { run: 1, direction: 'download', mbps: 0 }
const record = { spec, run: 1, phase: 'complete', path: 'Wi-Fi', results: [result], note: 'Study · 书房' }

test('local date filters use consecutive calendar midnights, including a daylight-saving transition', context => {
  const previous = process.env.TZ
  context.after(() => { if (previous) process.env.TZ = previous; else delete process.env.TZ })
  process.env.TZ = 'America/New_York'
  const filters = historyFilters({ from: '2026-03-08', to: '2026-03-08', address: ' 192.0.2.17 ', note: 'STUdy',
    protocol: 'tcp', phase: 'complete' })
  assert.equal(filters.from, '2026-03-08T05:00:00.000Z')
  assert.equal(filters.to, '2026-03-09T04:00:00.000Z')
  assert(matchesFilters({ ...record, savedAt: filters.from }, filters))
  assert(!matchesFilters({ ...record, savedAt: filters.to }, filters))
  assert(!matchesFilters({ ...record, savedAt: filters.from, note: '' }, filters))
  assert(matchesFilters({ ...record, spec: { ...spec, protocol: '' }, savedAt: filters.from }, filters))
  assert.deepEqual(historyFilters({ note: ' ', phase: '', protocol: '' }), {})
})

test('every matching-ID request keeps the same filters and aborts on a broken traversal', async () => {
  const library = Array.from({ length: 23 }, (_, i) => ({ ...record, id: String(i), note: i === 22 ? 'rare' : 'common' }))
  const filters = { protocol: 'tcp', note: 'common' }
  const engine = { async history(before, filter) {
    const items = library.filter(row => matchesFilters(row, filter))
    const start = before ? items.findIndex(r => r.id === before) + 1 : 0
    const records = items.slice(start, start + 10)
    return { records, next: items.length > start + 10 ? records.at(-1).id : undefined }
  } }
  assert.deepEqual((await historyPage(engine, [], { note: 'RARE' })).records, library.slice(22))
  const snapshot = await allHistoryIDs(engine, filters)
  library.push({ ...record, id: 'new', note: 'common' })
  assert.equal(snapshot.size, 22)
  assert(!snapshot.has('22') && !snapshot.has('new'))
  for (const bad of [{}, { records: [] }, { records: library, next: 'missing' }]) {
    await assert.rejects(allHistoryIDs({
      history: before => before ? bad : engine.history(before, filters),
    }), /History changed/)
  }
  await assert.rejects(allHistoryIDs({ history: async before => {
    if (before) throw new Error('stale')
    return engine.history(before, filters)
  } }), /stale/)
})

test('authenticated history encodes special characters and templates use separate routes', async () => {
  const calls = []
  const api = localControl(async (path, options) => {
    calls.push({ path, ...options })
    return Response.json(path.endsWith('/info') ? { token: 'secret' } : { profiles: [] })
  })
  await api.capabilities()
  const note = 'A&B + ? #书房'
  await api.history('cursor', { note, protocol: 'tcp' })
  const qs = new URL(calls[1].path, 'http://127.0.0.1').searchParams
  assert.deepEqual(Object.fromEntries(qs), { before: 'cursor', protocol: 'tcp', note })
  await api.templates()
  await api.saveTemplate({ name: 'Lab', spec })
  await api.deleteTemplate('key')
  assert.deepEqual(calls.slice(2).map(c => c.path.split('/').at(-1)), ['templates', 'save-template', 'delete-template'])
  assert(calls.slice(1).every(c => c.headers['X-WiFi-Token'] === 'secret'))
  assert.deepEqual(calls.slice(3).map(c => JSON.parse(c.body)), [{ name: 'Lab', spec }, { id: 'key' }])
})

test('emulator comparisons require a matching path source and two known stable paths', () => {
  const simulated = { ...record, pathSource: 'emulator' }
  assert(comparable([simulated, { ...simulated }]))
  for (const other of [record, { ...record, pathSource: 'device' }, { ...record, pathSource: 'synthetic' }]) {
    for (const pair of [[simulated, other], [other, simulated]]) {
      assert(!comparable(pair))
      assert.deepEqual(comparisonIssues(pair).map(i => i.reason), ['pathSource'])
    }
  }
  const unknown = { ...simulated, path: 'Unknown' }
  assert(!comparable([unknown, { ...unknown }]))
  assert(!comparable([simulated, unknown]))
  assert(!comparable([simulated, { ...simulated, pathChanged: true }]))
})

test('the comparison reason and eligibility share one rule', () => {
  for (const [change, reason] of [[{ path: 'Unknown' }, 'unknown'], [{ path: 'Ethernet' }, 'path'],
    [{ selfTest: true }, 'selfTest'], [{ pathChanged: true }, 'pathChanged'], [{ pathSource: 'emulator' }, 'pathSource'],
    [{ phase: 'error' }, 'incomplete'], [{ results: [] }, 'incomplete']]) {
    const pair = [record, { ...record, ...change }]
    assert(!comparable(pair))
    assert.deepEqual(comparisonIssues(pair).map(i => [i.index, i.reason]), [[1, reason]])
  }
  assert.deepEqual(comparisonIssues([record, { ...record, spec: { ...spec, duration: 30 } }]),
    [{ index: 1, reason: 'duration', expected: 10, actual: 30 }])
})

test('history reuse copies only editable settings and rejects unusable targets', () => {
  const draft = reusableSettings({ ...spec, note: 'private', id: 'old', token: 'secret', phase: 'complete' })
  assert.deepEqual(draft, { client: endpoint, settings: { ...defaults, direction: 'download' } })
  assert.deepEqual(reusableSettings({ ...spec, protocol: '' }), draft)
  assert.equal(reusableSettings({ ...spec, protocol: 'udp', bitrate: 456 }).settings.bitrate, 456)
  for (const bad of [{ address: 'example' }, { port: 0 }, { protocol: 'udp', bitrate: 0 }, { runs: 99 }]) {
    assert.equal(reusableSettings({ ...spec, ...bad }), null)
  }
})

test('only an active managed LAN listener generates an offline QR with a four-module margin', () => {
  const task = { phase: 'listening', spec: { ...endpoint, role: 'server' }, token: 'secret', note: 'private' }
  const link = connectLink(task, [endpoint])
  assert.equal(link, 'wifitest://connect?host=192.0.2.17&port=5201')
  const { path, size } = qrPath(link)
  assert(path.startsWith('M4 4'))
  for (const [, x, y] of path.matchAll(/M(\d+) (\d+)/g)) {
    assert(+x >= 4 && +y >= 4 && +x < size - 4 && +y < size - 4)
  }
  assert.equal(connectLink(task, []), '')
  for (const change of [{ phase: 'starting' }, { phase: 'complete' }, { externalServer: true }]) {
    assert.equal(connectLink({ ...task, ...change }, [endpoint]), '')
  }
  for (const address of ['127.0.0.1', '0.0.0.0', '169.254.4.5', '224.1.2.3', '10.0.00.2', '10.0.0.256']) {
    assert(!validEndpoint({ ...endpoint, address }))
  }
  for (const port of [1023, 65536, '5201', 5201.5]) assert(!validEndpoint({ ...endpoint, port }))
  assert(!validEndpoint({ ...endpoint, start: true }))
  assert(validEndpoint({ ...endpoint, port: 65535 }))
})

test('HTTP archives require complete rows and export raw per-run precision with empty missing directions', () => {
  const settings = { direction: 'download', runs: 3 }
  const rows = [45.321, 46, 0].map(download => ({ download, latency: 3.5111, jitter: 0 }))
  const event = { phase: 'complete', rows }
  const archive = completedQuickTest('2027-01-01T00:00:00Z', settings, event, [], [])
  assert.equal(archive.results.download, 45.321)
  assert.equal(archive.results.jitter, 0)
  assert.equal(archive.mode, 'http')
  assert.equal(quickCSV(archive).split('\r\n')[1], '1,45.321,,3.5111,0')
  for (const change of [{ phase: 'error' }, { phase: 'cancelled' }, { rows: rows.slice(1) }, { rows: [rows[0], rows[1], {}] }]) {
    assert.equal(completedQuickTest('', settings, { ...event, ...change }, [], []), null)
  }
})

test('radio series split at missing readings and preserve frequency, link directions and sources in CSV', () => {
  const at = n => new Date(Date.UTC(2027, 0, 1, 0, 0, n)).toISOString()
  const task = { ...record, pathSource: 'emulator', startedAt: at(0), timeline: true, wifiSamples:
    [0, 1, 2].map(i => ({ at: at(i + 1), phase: 'running', run: 1, direction: 'download',
      wifi: i === 1 ? null : { rssi: i ? -75 : -45, source: 'synthetic', frequency: 2437, rxRate: 300, txRate: 150 } })) }
  const { segments } = wifiSeries(task, 'timeline')
  assert.deepEqual(segments.filter(s => s.metric === 'rssi').map(s => s.points[0].value), [-45, -75])
  assert.deepEqual(segments.filter(s => s.metric === 'rxRate').map(s => s.points[0].value), [300, 300])
  const [header, first, missing] = samplesCSV(task).split('\r\n').map(s => s.split(','))
  assert.equal(first[header.indexOf('tx_rate_mbps')], '150')
  assert.equal(first[header.indexOf('rx_rate_mbps')], '300')
  assert.equal(first[header.indexOf('frequency_mhz')], '2437')
  assert.equal(first[header.indexOf('wifi_source')], 'synthetic')
  assert.equal(first[header.indexOf('path_source')], 'emulator')
  assert.equal(missing[header.indexOf('rx_rate_mbps')], '')
})
