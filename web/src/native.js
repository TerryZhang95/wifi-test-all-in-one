import { medians } from './measure.js'

export const defaults = Object.freeze({ protocol: 'tcp', bitrate: 0, latency: true, direction: 'both', streams: 1, duration: 10, warmup: 1, runs: 1 })
export const protocolDefaults = Object.freeze({
  tcp: defaults,
  udp: Object.freeze({ ...defaults, protocol: 'udp', bitrate: 100 }),
})

// The host may omit zero-valued fields on reconnect. Keep each protocol's
// preferences separate and use numeric values in every start request.
export function applySettings(previous, draft) {
  const protocol = draft.protocol || 'tcp'
  const udp = protocol === 'udp'
  if (udp && !validBitrate(draft.bitrate)) return previous
  const settings = { ...protocolDefaults[protocol], ...draft, protocol,
    streams: udp ? 1 : draft.streams ?? defaults.streams,
    bitrate: udp ? Number(draft.bitrate) : 0 }
  return { ...previous, [protocol]: settings }
}

export const active = phase => !['idle', 'complete', 'error', 'cancelled'].includes(phase)

export function validAddress(address) {
  const octets = address.split('.')
  return octets.length === 4 && octets.every(n => /^(0|[1-9]\d{0,2})$/.test(n) && Number(n) < 256)
}

export function validPort(port) {
  return /^\d{4,5}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535
}

export function sameEndpoint(a, b) {
  return !!a && !!b && a.address === b.address && Number(a.port) === Number(b.port)
}

// During a local transfer the client owns its cancellation. Do not let a
// server stop interrupt it, including the gap before our first client poll.
export function clientUsingListener(client, listener) {
  if (!listener || client.offline || !client.current || client.pending) return true
  return active(client.current.phase) && sameEndpoint(client.current.spec, listener)
}

export function serverRequest(host, addresses, advertise) {
  if (!addresses.some(a => a.address === host.address) || !validPort(host.port)) return null
  return { role: 'server', address: host.address, port: Number(host.port),
    advertise: !!advertise && !localAddress(host.address, addresses, true) }
}

export function localAddress(address, addresses, server = false) {
  return address.startsWith('127.') || (!server && addresses.some(item => item.address === address))
}

// The host knows the route when the test started. Addresses can change afterwards.
export function selfTest(task, addresses) {
  return task.selfTest ?? localAddress(task.spec.address, addresses, task.spec.role === 'server')
}

export function receiverRow({ spec, results }, run) {
  const row = {}
  for (const direction of spec.direction === 'both' ? ['download', 'upload'] : [spec.direction]) {
    const matches = (results ?? []).filter(r => r.run === run && r.direction === direction)
    const speed = matches[0]?.mbps
    if (matches.length === 1 && Number.isFinite(speed) && speed >= 0) row[direction] = speed
  }
  return row
}

export function summary(task) {
  const { spec, phase } = task
  const rows = []
  for (let run = 1; run <= spec.runs; run++) {
    const row = receiverRow(task, run)
    if (Object.keys(row).length !== (spec.direction === 'both' ? 2 : 1)) break
    rows.push(row)
  }
  return { rows, values: medians(rows), complete: phase === 'complete' && rows.length === spec.runs }
}

// Keep session credentials private to the loopback transport.
export function localControl(request = fetch, fragment = globalThis.location?.hash) {
  let token
  let browsing = Promise.resolve()
  async function send(path, body) {
    const headers = path === 'info' ? {} : { 'X-WiFi-Token': token }
    const session = /^#session=([A-Z2-7]{26,64})$/.exec(fragment)?.[1]
    if (path === 'info' && session) headers['X-WiFi-Session'] = session
    const controller = new AbortController()
    const options = { headers, cache: 'no-store', redirect: 'error', signal: controller.signal }
    if (body) {
      headers['Content-Type'] = 'application/json'
      options.method = 'POST'
      options.body = JSON.stringify(body)
    }
    const timer = setTimeout(() => controller.abort(), 5000)
    let response, data
    try {
      response = await request('/api/native/' + path, options)
      data = await response.json()
    } finally {
      clearTimeout(timer)
    }
    if (!response.ok) {
      const error = new Error(data.error || 'Request failed.')
      error.rejected = response.status === 400 || response.status === 409
      throw error
    }
    return data
  }
  return {
    async capabilities() {
      const { token: credential, ...info } = await send('info')
      token = credential
      return info
    },
    snapshot: (role = 'client') => send('status?role=' + role),
    profiles: () => send('profiles'),
    saveProfile: profile => send('save-profile', profile),
    deleteProfile: id => send('delete-profile', { id }),
    templates: () => send('templates'),
    saveTemplate: template => send('save-template', template),
    deleteTemplate: id => send('delete-template', { id }),
    network: address => send('network?address=' + encodeURIComponent(address)),
    // Serialize quick off/on changes so a delayed stop cannot cancel a new search.
    browse(enabled) {
      const command = browsing.then(() => send('browse', { enabled }))
      browsing = command.catch(() => {})
      return command
    },
    peers: () => send('peers'),
    localServers: () => send('local-servers'),
    history(before, filters = {}) {
      const params = new URLSearchParams(filters)
      if (before) params.set('before', before)
      const query = params.toString()
      return send(query ? 'history?' + query : 'history')
    },
    reveal: id => send('reveal', { id }),
    remove: id => send('delete', { id }),
    start: spec => send('start', spec),
    cancel: id => send('cancel', { id }),
  }
}

// Each role has its own status poll, generation and pending command.
// If a command loses its response, recover the snapshot before enabling Start.
export function observe(engine, update, schedule = setTimeout, role = 'client') {
  let info, current, timer, generation = 0, pending = true, offline = false
  let addressPolls = 0
  function publish(error = '') {
    update({ info, current, pending, offline, error })
  }
  async function refresh(command, refreshInfo = false) {
    clearTimeout(timer)
    const mine = ++generation
    if (command) {
      pending = true
      publish()
    }
    try {
      // Recheck the address of a running listener too, so a QR code
      // cannot keep advertising an interface lost after server startup.
      const checkAddresses = !command && current && (role === 'server' || !active(current.phase))
      if (!info || offline || refreshInfo || (checkAddresses && ++addressPolls >= 6)) {
        const next = await engine.capabilities()
        if (mine !== generation) return
        info = next
        addressPolls = 0
      }
      const next = await (command ? command() : engine.snapshot(role))
      if (mine !== generation) return
      if (!next?.phase || (next.spec?.role && next.spec.role !== role)) throw new Error('Missing role status')
      if (next.id !== current?.id || next.seq == null || current?.seq == null || next.seq >= current.seq) current = next
      offline = pending = false
      publish()
    } catch (error) {
      if (mine !== generation) return
      pending = false
      offline = !command || !error.rejected
      publish(offline ? 'Connection lost. Reconnecting to WiFi Test…' : error.message)
    }
    if (mine === generation) timer = schedule(() => refresh(), offline ? 2000 : active(current.phase) ? 400 : 2500)
  }
  refresh()
  return {
    resume() {
      if (!pending && (offline || !active(current.phase))) return refresh(null, true)
    },
    start(spec) {
      if (spec.role === role && !pending && !offline && !active(current.phase)) refresh(() => engine.start(spec))
    },
    cancel() {
      if (!pending && !offline && active(current.phase)) refresh(() => engine.cancel(current.id))
    },
    close() { generation++; clearTimeout(timer) },
  }
}

export function localTime(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.valueOf())) return '—'
  const pad = n => String(n).padStart(2, '0')
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-') + ' ' +
    [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(':')
}

const comparisonKeys = ['address', 'port', 'protocol', 'streams', 'duration', 'direction', 'warmup', 'runs', 'bitrate', 'latency']

export function comparisonIssues(records) {
  const first = records[0]
  const issues = []
  records.forEach((record, index) => {
    function add(reason, expected, actual) { issues.push({ index, reason, expected, actual }) }
    if (!summary(record).complete) add('incomplete')
    if (record.selfTest) add('selfTest')
    if (record.pathChanged) add('pathChanged')
    if (record.pathSource !== first.pathSource) add('pathSource')
    if (!record.path || record.path === 'Unknown') add('unknown')
    else if (first.path && first.path !== 'Unknown' && record.path !== first.path) add('path', first.path, record.path)
    for (const key of comparisonKeys) {
      if (record.spec[key] !== first.spec[key]) add(key, first.spec[key], record.spec[key])
    }
  })
  return issues
}

export function comparable(records) {
  return records.length > 1 && !comparisonIssues(records).length
}

// Whitelist editable fields. Never carry a note, ID, session or test result
// into a new command, even if a saved file has been edited outside the app.
export function reusableSettings(spec) {
  const { address, port, direction, duration, warmup, streams, runs, latency = false, bitrate = 0 } = spec
  const protocol = spec.protocol === '' || spec.protocol === undefined ? 'tcp' : spec.protocol
  if (typeof address !== 'string' || !validAddress(address) || !Number.isInteger(port) || !validPort(port) ||
      !['download', 'upload', 'both'].includes(direction) || ![5, 10, 30].includes(duration) || ![1, 3].includes(runs) ||
      !['tcp', 'udp'].includes(protocol) || (protocol === 'tcp' && bitrate !== 0) ||
      ![0, 1].includes(warmup) || ![1, 3].includes(streams) || typeof latency !== 'boolean' ||
      (protocol === 'udp' && (streams !== 1 || !validBitrate(bitrate)))) return null
  return { client: { address, port }, settings: { protocol, direction, duration, warmup, streams, runs, latency, bitrate } }
}

export const validBitrate = value => /^\d{1,4}$/.test(value) && Number(value) >= 1 && Number(value) <= 1000

// Files may have been edited outside the app. Bound any data used to size
// charts or enumerate runs before presenting the file in the history view.
export function validRecord({ spec, run, results, samples }) {
  return spec?.role === 'client' && [1, 3].includes(spec.runs) && [5, 10, 30].includes(spec.duration) &&
    ['download', 'upload', 'both'].includes(spec.direction) && Number.isInteger(run) && run >= 0 && run <= spec.runs &&
    (results?.length ?? 0) <= 6 && (samples?.length ?? 0) <= 240 &&
    (samples ?? []).every(p => p.run >= 1 && p.run <= spec.runs)
}
