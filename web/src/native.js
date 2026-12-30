import { medians } from './measure.js'

export const defaults = Object.freeze({ direction: 'both', streams: 1, duration: 10, warmup: 1, runs: 1 })
export const active = phase => !['idle', 'complete', 'error', 'cancelled'].includes(phase)

export function validAddress(address) {
  const octets = address.split('.')
  return octets.length === 4 && octets.every(n => /^(0|[1-9]\d{0,2})$/.test(n) && Number(n) < 256)
}

export function validPort(port) {
  return /^\d{4,5}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535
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
export function localControl(request = fetch) {
  let token
  async function send(path, body) {
    const headers = path === 'info' ? {} : { 'X-WiFi-Token': token }
    const options = { headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) }
    if (body) {
      headers['Content-Type'] = 'application/json'
      options.method = 'POST'
      options.body = JSON.stringify(body)
    }
    const response = await request('/api/native/' + path, options)
    const data = await response.json()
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
    snapshot: () => send('status'),
    start: spec => send('start', spec),
    cancel: id => send('cancel', { id }),
  }
}

// Only one status request at a time. A command supersedes an in-flight poll.
// If a command loses its response, recover the snapshot before enabling Start.
export function observe(engine, update, schedule = setTimeout) {
  let info, current, timer, generation = 0, pending = true, offline = false
  let idlePolls = 0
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
      // Recheck DHCP addresses every six idle polls (roughly 15 s).
      const idle = !command && current && !active(current.phase)
      if (!info || offline || refreshInfo || (idle && ++idlePolls >= 6)) {
        const next = await engine.capabilities()
        if (mine !== generation) return
        info = next
        idlePolls = 0
      }
      const next = await (command ? command() : engine.snapshot())
      if (mine !== generation) return
      if (!next?.phase) throw new Error('Missing status')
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
      if (!pending && !offline && !active(current.phase)) refresh(() => engine.start(spec))
    },
    cancel() {
      if (!pending && !offline && active(current.phase)) refresh(() => engine.cancel(current.id))
    },
    close() { generation++; clearTimeout(timer) },
  }
}
