import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { applySettings, protocolDefaults, comparable, localTime, validBitrate, validRecord, defaults, localAddress, localControl, observe, sameEndpoint, clientUsingListener, serverRequest, receiverRow, selfTest, summary, validAddress, validPort } from '../src/native.js'

const spec = { role: 'client', address: '192.168.0.2', port: 5201, ...defaults }
const warmup = { spec, id: 'a', seq: 1, phase: 'warmup', direction: 'download', run: 1 }
const running = { ...warmup, seq: 2, phase: 'running', elapsed: 4, mbps: null }
const complete = { ...running, seq: 3, phase: 'complete', results: [
  { run: 1, direction: 'download', mbps: 3267.12, seconds: 10, bytes: 4083900000 },
  { run: 1, direction: 'upload', mbps: 70, seconds: 10, bytes: 87500000 },
] }

test('IPv4, custom port and same-host warnings distinguish a listener from a client', () => {
  for (const input of ['127.0.0.1', '192.168.1.50']) assert.ok(validAddress(input))
  for (const input of ['host', '1.2.3', '0.0.0.256', '127.01.0.1', '1.2.3.4:5201']) assert.ok(!validAddress(input))
  for (const port of [1024, '5201', 65535]) assert.ok(validPort(port))
  for (const port of [1023, '5e03', '5201.5', 65536]) assert.ok(!validPort(port))
  const addresses = [{ name: 'en0', address: spec.address }]
  assert.ok(localAddress(spec.address, addresses))
  assert.ok(!localAddress(spec.address, addresses, true))
  assert.ok(localAddress('127.0.0.1', addresses, true))
})

test('only complete receiver rows count, independent of live speed or plot scale', () => {
  assert.deepEqual(summary({ ...complete, mbps: 99 }).values, { download: 3267.12, upload: 70 })
  const multi = { ...complete, spec: { ...spec, runs: 3 },
    results: [2, 0, 1].flatMap(i => complete.results.map(r => ({ ...r, run: i + 1, mbps: r.mbps + i }))) }
  assert.deepEqual(summary(multi).values, { download: 3268.12, upload: 71 })
  assert.equal(summary(multi).complete, true)
  assert.equal(summary({ ...multi, phase: 'error' }).complete, false)
  assert.equal(summary({ ...multi, results: multi.results.slice(1) }).complete, false)
  assert.equal(summary({ ...complete, results: complete.results.concat(complete.results) }).complete, false)
  assert.equal(summary({ ...complete, results: [{ ...complete.results[0], mbps: null }, complete.results[1]] }).complete, false)
  assert.deepEqual(summary({ ...complete, spec: { ...spec, direction: 'upload' } }).values, { upload: 70 })
})

test('loopback adapter isolates the session token and sends fixed commands', async () => {
  const calls = []
  const engine = localControl(async (path, options) => {
    calls.push({ path, ...options })
    return Response.json(path.endsWith('/info') ? { available: true, token: 'session' } : running)
  })
  assert.deepEqual(await engine.capabilities(), { available: true })
  await engine.snapshot()
  await engine.start(spec)
  await engine.cancel('a')
  assert.deepEqual(calls.map(c => c.path), ['info', 'status?role=client', 'start', 'cancel'].map(s => '/api/native/' + s))
  assert.deepEqual(calls[0].headers, {})
  for (const call of calls.slice(1)) {
    assert.equal(call.headers['X-WiFi-Token'], 'session')
    assert.equal(call.redirect, 'error')
  }
  assert.deepEqual(JSON.parse(calls[2].body), spec)
  assert.deepEqual(JSON.parse(calls[3].body), { id: 'a' })
})

// Deterministic client-only engine. No browser, command line or loopback service required.
async function simulate(t, snapshots, overrides = {}, role = 'client') {
  const updates = []
  let tick
  const engine = {
    capabilities: async () => ({ available: true, roles: ['client'] }),
    snapshot: async () => snapshots.shift(),
    start: async () => warmup,
    cancel: async id => ({ ...running, id, seq: 4, phase: 'cancelled' }),
    ...overrides,
  }
  const control = observe(engine, state => updates.push(state), callback => { tick = callback }, role)
  t.after(control.close)
  await setImmediate()
  return { ...control, state: () => updates.at(-1), poll: () => tick() }
}

test('duplicate starts, missing live rate, late sequences, completion and retry', async t => {
  let starts = 0
  const sim = await simulate(t, [{ phase: 'idle' }, running, warmup, complete], {
    start: async () => ({ ...warmup, id: ++starts === 1 ? 'a' : 'b' }),
  })
  assert.deepEqual(sim.state().info.roles, ['client'])
  sim.start(spec)
  sim.start(spec)
  await setImmediate()
  assert.equal(starts, 1)
  await sim.poll()
  assert.equal(sim.state().current.mbps, null)
  await sim.poll()
  assert.equal(sim.state().current.phase, 'running')
  await sim.poll()
  assert.equal(sim.state().current.phase, 'complete')
  sim.start(spec)
  await setImmediate()
  assert.equal(sim.state().current.id, 'b')
})

test('refresh restores a live test and cancellation supersedes an outstanding status read', async t => {
  let finish
  const delayed = new Promise(resolve => { finish = resolve })
  const sim = await simulate(t, [running, delayed])
  const stale = sim.poll()
  sim.cancel()
  await setImmediate()
  finish(complete)
  await stale
  assert.equal(sim.state().current.phase, 'cancelled')
  assert.equal(sim.state().current.id, 'a')
})

test('lost start response blocks another start until the host confirms its state', async t => {
  let calls = 0
  const sim = await simulate(t, [{ phase: 'idle' }, running], {
    start: async () => { calls++; throw new Error('disconnected') },
  })
  sim.start(spec)
  await setImmediate()
  assert.equal(sim.state().offline, true)
  sim.start(spec)
  assert.equal(calls, 1)
  await sim.poll()
  assert.equal(sim.state().offline, false)
  assert.equal(sim.state().current.phase, 'running')
})

test('a listener observer cannot start a client task and cancels only its listener', async t => {
  const listener = { spec: { role: 'server', address: spec.address, port: 5201 }, id: 's', seq: 1, phase: 'listening' }
  const sim = await simulate(t, [listener, { ...listener, seq: 2, phase: 'connected' }],
    { cancel: async id => ({ ...listener, id, seq: 3, phase: 'cancelled' }) }, 'server')
  sim.start(spec)
  assert.equal(sim.state().current.phase, 'listening')
  await sim.poll()
  assert.equal(sim.state().current.phase, 'connected')
  sim.cancel()
  await setImmediate()
  assert.equal(sim.state().current.id, 's')
  assert.equal(sim.state().current.phase, 'cancelled')
})

test('show the current download during upload without borrowing results from another run', () => {
  const upload = { ...running, direction: 'upload', spec: { ...spec, runs: 3 }, run: 2,
    results: [...complete.results, { ...complete.results[0], run: 2, mbps: 903 }] }
  assert.deepEqual(receiverRow(upload, 2), { download: 903 })
  assert.deepEqual(receiverRow(upload, 3), {})
  assert.equal(summary(upload).rows.length, 1)
  assert.equal(summary(upload).complete, false)
})

test('host self-test status survives DHCP changes in either direction, with legacy fallback', () => {
  const local = [{ address: spec.address, name: 'en0' }]
  assert.equal(selfTest({ ...complete, selfTest: true }, []), true)
  assert.equal(selfTest({ ...complete, selfTest: false }, local), false)
  assert.equal(selfTest(complete, local), true)
  assert.equal(selfTest(complete, []), false)
})

test('idle polling and returning to the window refresh local addresses', async t => {
  let calls = 0
  const sim = await simulate(t, Array(8).fill({ phase: 'idle' }), {
    capabilities: async () => ({ addresses: [{ address: '192.168.0.' + ++calls }] }),
  })
  for (let i = 0; i < 5; i++) await sim.poll()
  assert.equal(calls, 1)
  await sim.poll()
  assert.equal(sim.state().info.addresses[0].address, spec.address)
  await sim.resume()
  assert.equal(sim.state().info.addresses[0].address, '192.168.0.3')
})

test('window focus cannot interrupt a start request or replace a live task', async t => {
  let finish
  const sim = await simulate(t, [{ phase: 'idle' }], {
    start: () => new Promise(resolve => { finish = resolve }),
  })
  sim.start(spec)
  await sim.resume()
  assert.ok(sim.state().pending)
  finish(warmup)
  await setImmediate()
  await sim.resume()
  assert.equal(sim.state().current, warmup)
})

test('TCP and UDP start with latency enabled and bounded integer UDP targets', () => {
  assert.equal(defaults.latency, true)
  assert.equal(defaults.protocol, 'tcp')
  for (const value of [0, '', '0.5', -1, '1e2', 1001, Infinity]) assert.equal(validBitrate(value), false)
  for (const value of [1, 10, '50', 100, 1000]) assert.equal(validBitrate(value), true)
})

test('UDP loss and missing RTT are not replaced with successful measurements', () => {
  const task = { ...complete, spec: { ...spec, protocol: 'udp', bitrate: 50, direction: 'upload' },
    results: [{ run: 1, direction: 'upload', mbps: 0, lostPercent: 100 }] }
  assert.deepEqual(summary(task).values, { upload: 0 })
  assert.equal(summary(task).complete, true)
  assert.equal(summary({ ...task, results: [] }).complete, false)
})

test('comparisons require matching settings and a stable, non-local path', () => {
  const task = { ...complete, path: 'Wi-Fi' }
  assert.equal(comparable([task, { ...task, note: 'Second' }]), true)
  for (const change of [{ path: 'Ethernet' }, { phase: 'error' }, { selfTest: true }, { pathChanged: true }]) {
    assert.equal(comparable([task, { ...task, ...change }]), false)
  }
  for (const change of [{ protocol: 'udp' }, { bitrate: 100 }, { latency: false }, { duration: 30 }, { streams: 3 }]) {
    assert.equal(comparable([task, { ...task, spec: { ...spec, ...change } }]), false)
  }
})

test('managed files have second resolution and requests operate only on opaque IDs', async () => {
  const calls = []
  const engine = localControl(async (path, options) => {
    calls.push({ path, ...options })
    return Response.json({ token: 'session' })
  })
  await engine.capabilities()
  await engine.network('192.168.1.2')
  await engine.browse(true)
  await engine.peers()
  await engine.localServers()
  await engine.browse(false)
  await engine.history()
  await engine.history('a&b')
  await engine.reveal('a')
  await engine.remove('b')
  assert.deepEqual(calls.map(c => c.path.split('/').at(-1)),
    ['info', 'network?address=192.168.1.2', 'browse', 'peers', 'local-servers', 'browse', 'history', 'history?before=a%26b', 'reveal', 'delete'])
  for (const call of calls.slice(1)) assert.equal(call.headers['X-WiFi-Token'], 'session')
  assert.deepEqual(calls.filter(c => c.method === 'POST').map(c => JSON.parse(c.body)),
    [{ enabled: true }, { enabled: false }, { id: 'a' }, { id: 'b' }])
  assert.equal(localTime(new Date(2026, 9, 3, 4, 5, 6).toISOString()), '2026-10-03 04:05:06')
})

test('edited history files cannot request an unbounded run list or summary', () => {
  assert.equal(validRecord(complete), true)
  assert.equal(validRecord({ ...complete, run: 1e12 }), false)
  assert.equal(validRecord({ ...complete, spec: { ...spec, runs: 1e12 } }), false)
  assert.equal(validRecord({ ...complete, samples: [{ run: 1e12 }] }), false)
})

test('concurrent observers recover independently and cancelling a client preserves the server', async t => {
  const roles = [], cancelled = []
  const server = { spec: { role: 'server', address: spec.address, port: spec.port }, id: 's', phase: 'listening' }
  const host = {
    snapshot: async role => {
      roles.push(role)
      return role === 'server' ? server : running
    },
    cancel: async id => {
      cancelled.push(id)
      return { ...(id === server.id ? server : running), phase: 'cancelled', seq: 5 }
    },
  }
  const test = await simulate(t, [], host)
  const listener = await simulate(t, [], host, 'server')
  assert.deepEqual(roles, ['client', 'server'])
  assert.equal(test.state().current.id, running.id)
  assert.equal(listener.state().current.id, server.id)
  assert.ok(clientUsingListener(test.state(), server.spec))
  test.cancel()
  await setImmediate()
  assert.equal(test.state().current.phase, 'cancelled')
  assert.equal(listener.state().current.phase, 'listening')
  assert.equal(clientUsingListener(test.state(), server.spec), false)
  listener.cancel()
  await setImmediate()
  assert.deepEqual(cancelled, [running.id, server.id])
})

test('managed listener controls exclude duplicate endpoints and protect only matching active tests', () => {
  assert.ok(sameEndpoint(spec, { address: spec.address, port: String(spec.port) }))
  assert.equal(sameEndpoint(spec, null), false)
  for (const endpoint of [{ ...spec, address: '127.0.0.1' }, { ...spec, port: 5202 }]) {
    assert.equal(clientUsingListener({ current: running }, endpoint), false)
    assert.equal(sameEndpoint(spec, endpoint), false)
  }
  assert.ok(clientUsingListener({ current: complete, pending: true }, spec))
  assert.ok(clientUsingListener({ current: complete, offline: true }, spec))
  assert.equal(clientUsingListener({ current: complete }, spec), false)
})

test('role-specific polls and explicit profile actions use separate authenticated endpoints', async () => {
  const calls = []
  const api = localControl(async (path, options) => {
    calls.push({ path, ...options })
    return Response.json({ token: 'session' })
  })
  await api.capabilities()
  await api.snapshot('server')
  await api.snapshot('client')
  await api.profiles()
  const profile = { name: 'Lab', settings: defaults }
  await api.saveProfile(profile)
  await api.deleteProfile('id')
  assert.deepEqual(calls.slice(1).map(c => c.path.split('/').at(-1)),
    ['status?role=server', 'status?role=client', 'profiles', 'save-profile', 'delete-profile'])
  for (const call of calls.slice(1)) assert.equal(call.headers['X-WiFi-Token'], 'session')
  assert.deepEqual(calls.filter(c => c.method === 'POST').map(c => JSON.parse(c.body)), [profile, { id: 'id' }])
})

test('server status polling, idle refresh and reconnect never start or restart a listener', async t => {
  const endpoint = { address: '127.0.0.1', port: 5201 }
  const request = serverRequest(endpoint, [endpoint], false)
  const starts = []
  let snapshot = { phase: 'idle' }
  const sim = await simulate(t, [], {
    capabilities: async () => ({ available: true, roles: ['client', 'server'], addresses: [endpoint] }),
    snapshot: async () => {
      if (!snapshot) throw new Error('disconnected')
      return snapshot
    },
    start: async spec => {
      starts.push(spec)
      snapshot = { phase: 'listening', spec, id: 'listener' }
      return snapshot
    },
  }, 'server')
  await sim.poll()
  await sim.resume()
  assert.deepEqual(starts, [])
  sim.start(request)
  await setImmediate()
  const listening = snapshot
  snapshot = null
  await sim.poll()
  assert.equal(sim.state().offline, true)
  snapshot = listening
  await sim.resume()
  assert.equal(sim.state().current.phase, 'listening')
  snapshot = { ...listening, phase: 'cancelled' }
  await sim.poll()
  await sim.resume()
  assert.equal(sim.state().current.phase, 'cancelled')
  assert.deepEqual(starts, [request])
})

test('manual server requests use the chosen local endpoint and never advertise loopback', () => {
  const lan = { address: '192.168.1.21', port: '5432' }
  const loopback = { address: '127.0.0.1', port: 5201 }
  const addresses = [lan, loopback]
  assert.deepEqual(serverRequest(lan, addresses, true),
    { role: 'server', address: lan.address, port: 5432, advertise: true })
  assert.deepEqual(serverRequest(loopback, addresses, true),
    { role: 'server', ...loopback, advertise: false })
  assert.equal(serverRequest(lan, [loopback], false), null)
  assert.equal(serverRequest({ ...lan, port: '0' }, addresses, false), null)
})

test('TCP and UDP keep separate applied values when switching and resetting protocols', () => {
  assert.deepEqual(protocolDefaults.udp, { ...defaults, protocol: 'udp', bitrate: 100 })
  const tcp = { ...defaults, direction: 'download', streams: 3, duration: 30, warmup: 0, runs: 3, latency: false }
  const first = applySettings(protocolDefaults, tcp)
  assert.deepEqual(first.tcp, tcp)
  assert.deepEqual(first.udp, protocolDefaults.udp)
  const next = applySettings(first, { ...first.udp, direction: 'upload', duration: 5, bitrate: '275' })
  assert.deepEqual(next.udp, { ...protocolDefaults.udp, direction: 'upload', duration: 5, bitrate: 275 })
  assert.deepEqual(next.tcp, tcp)
  const reset = applySettings(next, protocolDefaults.udp)
  assert.deepEqual(reset.udp, protocolDefaults.udp)
  assert.deepEqual(reset.tcp, tcp)
  assert.equal(next.udp.bitrate, 275)
})

test('invalid targets leave applied settings untouched and host snapshots restore protocol fields', () => {
  for (const bitrate of ['0', '', '1.5', '1e2', 1001]) {
    assert.equal(applySettings(protocolDefaults, { ...protocolDefaults.udp, bitrate }), protocolDefaults)
  }
  const restored = applySettings(protocolDefaults, { ...defaults, protocol: 'udp', streams: 3, bitrate: '50' })
  assert.equal(restored.udp.streams, 1)
  assert.equal(restored.udp.bitrate, 50)
  assert.deepEqual(applySettings(restored, { streams: 3 }).tcp, { ...defaults, streams: 3 })
})

test('the host session fragment is sent only to the private bootstrap endpoint', async () => {
  const calls = []
  const session = 'A'.repeat(26)
  const engine = localControl(async (path, { headers }) => {
    calls.push({ path, headers })
    return Response.json({ token: 'credential', roles: ['client'], platform: 'ios' })
  }, '#session=' + session)
  assert.deepEqual(await engine.capabilities(), { roles: ['client'], platform: 'ios' })
  await engine.history()
  assert.deepEqual(calls, [
    { path: '/api/native/info', headers: { 'X-WiFi-Session': session } },
    { path: '/api/native/history', headers: { 'X-WiFi-Token': 'credential' } },
  ])
})
