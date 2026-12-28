const warmup = 1000
const target = 10000

export function latencyStats(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  const mid = Math.floor(samples.length / 2)
  const latency = (sorted[mid] + sorted[Math.floor((samples.length - 1) / 2)]) / 2
  const variation = samples.slice(1).reduce((sum, ms, i) => sum + Math.abs(ms - samples[i]), 0)
  return { latency, jitter: variation / (samples.length - 1) }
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

async function download(reader, now, live) {
  let start = now()
  let warming = true
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      const end = now()
      if (done) throw new Error('Download ended early. Check the connection and retry.')
      const elapsed = end - start
      if (warming) {
        // Discard the entire read that straddles the warm-up boundary.
        if (elapsed >= warmup) {
          warming = false
          start = end
        }
        continue
      }
      bytes += value.byteLength
      const speed = mbps(bytes, elapsed)
      if (elapsed >= target) return speed
      if (elapsed > 0) live(speed, elapsed)
    }
  } finally {
    await reader.cancel()
  }
}

async function upload(info, send, now, live) {
  const buffer = new Uint8Array(Math.min(info.maxUploadBytes, 8 * 1024 ** 2))
  let size = Math.min(buffer.length, 64 * 1024)
  const timeout = info.uploadLimitSeconds * 1000
  for (const warming of [true, false]) {
    const start = now()
    let bytes = 0
    let elapsed = 0
    do {
      const body = buffer.subarray(0, size)
      const response = await send('upload', 200, timeout, body)
      const ack = await response.json()
      const end = now()
      if (ack.receivedBytes !== size) throw new Error('Upload size mismatch. Retry the test.')
      bytes += size
      const duration = end - start - elapsed
      elapsed = end - start
      // Keep acknowledgements frequent on slower connections and bound memory on fast ones.
      if (duration < 100) size = Math.min(buffer.length, size * 2)
      if (duration > 400) size = Math.max(Math.min(4096, buffer.length), Math.floor(size / 2))
      if (!warming && elapsed > 0) live(mbps(bytes, elapsed), elapsed)
    } while (elapsed < (warming ? warmup : target))
    if (!warming) return mbps(bytes, elapsed)
  }
}

export async function measure(report, send = request, now = () => performance.now()) {
  const results = {}
  let last = -Infinity
  function update(phase, speed = null, elapsed = 0) {
    const time = now()
    if (speed !== null && time - last < 200) return
    last = time
    report({ phase, results: { ...results }, speed, progress: Math.min(1, elapsed / target) })
  }

  update('latency')
  const info = await (await send('info', 200, 5000)).json()
  if (!Number.isSafeInteger(info.maxUploadBytes) || info.maxUploadBytes < 1 ||
    ![info.uploadLimitSeconds, info.downloadLimitSeconds].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2147483)) {
    throw new Error('Unexpected server limits. Check the server version.')
  }
  await send('ping', 204, 5000)
  const samples = []
  for (let i = 0; i < 10; i++) {
    const start = now()
    await send('ping', 204, 5000)
    samples.push(now() - start)
  }
  Object.assign(results, latencyStats(samples))
  update('download')
  const stream = await send('download', 200, info.downloadLimitSeconds * 1000)
  results.download = await download(stream.body.getReader(), now, (speed, ms) => update('download', speed, ms))
  update('upload')
  results.upload = await upload(info, send, now, (speed, ms) => update('upload', speed, ms))
  return results
}
