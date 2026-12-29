import { defaults, supported } from './settings.js'

function median(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  const mid = Math.floor(samples.length / 2)
  return (sorted[mid] + sorted[Math.floor((samples.length - 1) / 2)]) / 2
}

export function latencyStats(samples) {
  const variation = samples.slice(1).reduce((sum, ms, i) => sum + Math.abs(ms - samples[i]), 0)
  return { latency: median(samples), jitter: variation / (samples.length - 1) }
}

export function mbps(bytes, ms) {
  return bytes * 8 / (ms * 1000)
}

function deadline(timeout) {
  if (AbortSignal.timeout) return AbortSignal.timeout(timeout)
  const controller = new AbortController()
  setTimeout(() => controller.abort(), timeout)
  return controller.signal
}

async function request(path, status, timeout, body) {
  const response = await fetch('/api/' + path, {
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
    signal: deadline(timeout),
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body }),
  })
  if (response.status === 429) throw new Error('Server busy. Wait a moment and try again.')
  if (response.status !== status) throw new Error(`Server returned HTTP ${response.status}. Check the server and retry.`)
  return response
}

export async function serverInfo(send = request) {
  const info = await (await send('info', 200, 5000)).json()
  if (!Number.isSafeInteger(info.maxUploadBytes) || info.maxUploadBytes < 1 ||
    ![info.uploadLimitSeconds, info.downloadLimitSeconds].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2147483) ||
    (info.blockSizesBytes != null && !Array.isArray(info.blockSizesBytes))) {
    throw new Error('Unexpected server limits. Check the server version.')
  }
  return info
}

// Both directions advance only on a completed read or a verified acknowledgement.
async function transfer(next, now, report, { warmup, duration, interval }) {
  let start = now()
  if (warmup) {
    do { await next() } while (now() - start < warmup * 1000)
    start = now()
  }
  report({ measuredAt: start })
  let bytes = 0
  let lastBytes = 0
  let last = start
  while (true) {
    bytes += await next()
    const end = now()
    if (end - start >= duration * 1000) return mbps(bytes, end - start)
    if (end - last >= interval) {
      report({ speed: mbps(bytes - lastBytes, end - last), measuredAt: start })
      last = end
      lastBytes = bytes
    }
  }
}

async function download(info, send, now, report, settings) {
  const query = settings.blockBytes ? '?blockBytes=' + settings.blockBytes : ''
  const stream = await send('download' + query, 200, info.downloadLimitSeconds * 1000)
  const reader = stream.body.getReader()
  async function read() {
    const { done, value } = await reader.read()
    if (done) throw new Error('Download ended early. Check the connection and retry.')
    return value.byteLength
  }
  try {
    return await transfer(read, now, report, settings)
  } finally {
    await reader.cancel()
  }
}

function upload(info, send, now, report, settings) {
  const maxAutoBytes = 8 * 1024 ** 2
  const buffer = new Uint8Array(settings.blockBytes || Math.min(info.maxUploadBytes, maxAutoBytes))
  let size = settings.blockBytes || Math.min(buffer.length, 64 * 1024)
  let fullBody
  function body() {
    if (settings.blockBytes || size !== maxAutoBytes) return buffer.subarray(0, size)
    // Keep one immutable snapshot across size changes, or stick to the original buffer on failure.
    if (!fullBody) {
      try {
        fullBody = new Blob([buffer])
      } catch {
        fullBody = buffer
      }
    }
    return fullBody
  }

  async function post() {
    const start = now()
    const response = await send('upload', 200, info.uploadLimitSeconds * 1000, body())
    const { receivedBytes } = await response.json()
    if (receivedBytes !== size) throw new Error('Upload size mismatch. Retry the test.')
    if (!settings.blockBytes) {
      const duration = now() - start
      if (duration < 100) size = Math.min(buffer.length, size * 2)
      if (duration > 400) size = Math.max(Math.min(4096, buffer.length), Math.floor(size / 2))
    }
    return receivedBytes
  }
  return transfer(post, now, report, settings)
}

export async function measure(report, send = request, now = () => performance.now(), settings = defaults) {
  const results = {}
  report({ phase: 'latency', speed: null, results: {} })
  const info = await serverInfo(send)
  if (!supported(settings, info)) throw new Error('These settings are unavailable on this server. Review Advanced and retry.')
  await send('ping', 204, 5000)
  const samples = []
  for (let i = 0; i < 10; i++) {
    const start = now()
    await send('ping', 204, 5000)
    samples.push(now() - start)
  }
  Object.assign(results, latencyStats(samples))
  for (const [phase, run] of Object.entries({ download, upload })) {
    if (settings.direction !== 'both' && settings.direction !== phase) continue
    const update = data => report({ phase, results: { ...results }, ...data })
    update({ speed: null })
    results[phase] = await run(info, send, now, update, settings)
  }
  return results
}

export function medians(rows) {
  const results = {}
  for (const key of Object.keys(rows[0] ?? {})) {
    results[key] = median(rows.map(row => row[key]))
  }
  return results
}

export async function sequence(settings, report, run = measure, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const rows = []
  for (let i = 1; i <= settings.runs; i++) {
    const update = data => report({ ...data, run: i, rows: [...rows] })
    const results = await run(update, request, () => performance.timeOrigin + performance.now(), settings)
    rows.push(results)
    if (i < settings.runs && settings.pause) {
      update({ phase: 'pause', results, until: performance.timeOrigin + performance.now() + settings.pause * 1000 })
      await sleep(settings.pause * 1000)
    }
  }
  report({ phase: 'complete', rows, results: medians(rows) })
}
