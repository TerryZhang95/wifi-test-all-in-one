import { test } from 'node:test'
import assert from 'node:assert/strict'
import { latencyStats, mbps, measure, sequence, medians } from '../src/measure.js'
import { defaults, choices, estimate } from '../src/settings.js'

test('decimal Mbps and HTTP jitter use acquisition order', () => {
  assert.equal(mbps(12500000, 1000), 100)
  assert.deepEqual(latencyStats([10, 14, 11]), { latency: 11, jitter: 3.5 })
})

const maxAutoBytes = 8 * 1024 ** 2

function payloadSize(body) {
  if (body instanceof Uint8Array) return body.byteLength
  assert.ok(body instanceof Blob)
  return body.size
}

function fixture({ early, mismatch, fast, limit, fullError } = {}) {
  let clock = 0
  let pings = 0
  let closed = false
  const updates = []
  const uploads = []
  const reads = [[600, 999], [500, 999], [9999, 1000], [11, 100]]
  const reader = {
    read() {
      if (early) return { done: true }
      const [delay, byteLength] = reads.shift()
      clock += delay
      return { value: { byteLength } }
    },
    cancel() { closed = true },
  }

  function send(path, status, timeout, data) {
    switch (path) {
      case 'info':
        return { json: () => ({ maxUploadBytes: limit ?? (fast ? maxAutoBytes : 1000), downloadLimitSeconds: 20, uploadLimitSeconds: 15 }) }
      case 'ping':
        assert.equal(status, 204)
        clock += pings++ === 0 ? 100 : pings
        return
      case 'download':
        assert.equal(timeout, 20000)
        assert.equal(pings, 11)
        return { body: { getReader: () => reader } }
      case 'upload':
        assert.equal(timeout, 15000)
        assert.ok(closed)
        uploads.push(data)
        const size = payloadSize(data)
        if (size === maxAutoBytes && fullError) throw fullError
        return {
          json() {
            clock += fast ? 50 : uploads.length <= 2 ? 600 : 3500
            return { receivedBytes: mismatch === size ? size - 1 : size }
          },
        }
      default: assert.fail(path)
    }
  }

  return { run: () => measure(event => updates.push({ ...event, clock }), send, () => clock),
    updates, uploads, closed: () => closed }
}

test('exclude warm-ups and include final read and acknowledgement with actual elapsed time', async () => {
  const { run, updates, uploads } = fixture()
  assert.deepEqual(await run(), {
    latency: 6.5, jitter: 1,
    download: mbps(1100, 10010),
    upload: mbps(3000, 10500),
  })
  assert.equal(uploads.length, 5)
  assert.deepEqual(updates.filter(e => e.speed === null).map(e => e.phase), ['latency', 'download', 'upload'])
  assert.equal(updates.find(e => e.phase === 'upload' && e.speed != null).speed, mbps(1000, 3500))
})

test('fast uploads reuse one bounded buffer and throttle live updates', async () => {
  const { run, updates, uploads } = fixture({ fast: true })
  const results = await run()
  const ramp = uploads.slice(0, 7)
  assert.deepEqual(ramp.map(view => view.length), [64, 128, 256, 512, 1024, 2048, 4096].map(kib => kib * 1024))
  assert.ok(ramp.every(view => view instanceof Uint8Array && view.buffer === ramp[0].buffer))
  assert.equal(ramp[0].buffer.byteLength, maxAutoBytes)
  assert.ok(uploads[7] instanceof Blob)
  assert.equal(uploads[7].size, maxAutoBytes)
  assert.ok(uploads.slice(7).every(body => body === uploads[7]))
  assert.equal(results.upload, mbps(200 * maxAutoBytes, 10000))
  const live = updates.filter(e => e.phase === 'upload' && e.speed != null)
  assert.ok(live.length > 1)
  live.slice(1).forEach((event, i) => assert.ok(event.clock - live[i].clock >= 200))
})

test('interrupted downloads close the reader and prevent uploads', async () => {
  const { run, uploads, closed } = fixture({ early: true })
  await assert.rejects(run(), /ended early/)
  assert.ok(closed())
  assert.equal(uploads.length, 0)
})

test('a partial upload never produces a result', async () => {
  for (const mismatch of [1000, maxAutoBytes]) {
    const { run, uploads } = fixture({ mismatch, fast: mismatch === maxAutoBytes })
    await assert.rejects(run(), /size mismatch/)
    assert.equal(uploads.length, mismatch === maxAutoBytes ? 8 : 1)
  }
})

test('busy and timed-out requests fail before reading a body', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/info')
    assert.equal(options.mode, 'same-origin')
    assert.ok(options.signal instanceof AbortSignal)
    return { status: 429 }
  })
  await assert.rejects(measure(() => {}), /Server busy/)
  fetch.mock.mockImplementation(async () => { throw new DOMException('Deadline', 'TimeoutError') })
  await assert.rejects(measure(() => {}), { name: 'TimeoutError' })
})

const info = { maxUploadBytes: 8388608, downloadLimitSeconds: 75, uploadLimitSeconds: 15,
  blockSizesBytes: [16384, 1048576] }

function simulate(settings, chunks, limits = info) {
  let time = 0
  let pings = 0
  const live = []
  const uploads = []
  function send(path, status, timeout, body) {
    if (path === 'info') return { json: () => limits }
    if (path === 'ping') { time += 1; pings++; return }
    assert.equal(pings, 11)
    if (settings.direction === 'upload') {
      assert.equal(path, 'upload')
      assert.equal(timeout, 15000)
      assert.ok(body instanceof Uint8Array)
      uploads.push(body.length)
      return { json() {
        time += chunks.shift()[0]
        return { receivedBytes: body.length }
      } }
    }
    assert.equal(path, 'download' + (settings.blockBytes ? '?blockBytes=' + settings.blockBytes : ''))
    assert.equal(timeout, limits.downloadLimitSeconds * 1000)
    return { body: { getReader: () => ({
      read() {
        const [delay, byteLength] = chunks.shift()
        time += delay
        return { value: { byteLength } }
      },
      cancel() {},
    }) } }
  }
  const result = measure(event => {
    if (event.speed != null) live.push(event.speed)
  }, send, () => time, { ...defaults, ...settings })
  return { result, live, uploads }
}

test('partial final intervals use total bytes, zero warm-up includes the first chunk', async () => {
  for (const interval of [200, 500, 1000, 2000]) {
    const { result, live } = simulate({ direction: 'download', warmup: 0, duration: 5, interval },
      [[2000, 1000], [2100, 2000], [950, 100]])
    assert.deepEqual(await result, { download: mbps(3100, 5050), latency: 1, jitter: 0 })
    assert.deepEqual(live, [mbps(1000, 2000), mbps(2000, 2100)])
  }
})

test('fixed uploads never resize and wait for the last acknowledgement', async () => {
  for (const blockBytes of info.blockSizesBytes) {
    const { result, uploads } = simulate({ direction: 'upload', warmup: 0, duration: 5, blockBytes },
      [[30], [850], [4500]])
    assert.deepEqual(await result, { upload: mbps(3 * blockBytes, 5380), latency: 1, jitter: 0 })
    assert.deepEqual(uploads, [blockBytes, blockBytes, blockBytes])
  }
})

test('long fixed downloads request the advertised size and omit five seconds', async () => {
  for (const blockBytes of info.blockSizesBytes) {
    const { result } = simulate({ direction: 'download', warmup: 5, duration: 60, blockBytes },
      [[5000, 1000], [60000, 12345]])
    assert.equal((await result).download, mbps(12345, 60000))
  }
})

test('older servers restrict downloads and reject stale settings before transfer', async () => {
  const legacy = { ...info, blockSizesBytes: undefined, downloadLimitSeconds: 20 }
  assert.deepEqual(choices(defaults, legacy).blockBytes, [0])
  assert.deepEqual(choices(defaults, legacy).duration, [5, 10, 15])
  assert.deepEqual(choices({ ...defaults, warmup: 5 }, legacy).duration, [5, 10])
  for (const settings of [{ blockBytes: 16384 }, { blockBytes: -1 }, { duration: 60 }]) {
    await assert.rejects(simulate(settings, [], legacy).result, /unavailable/)
  }
})

test('only pause between complete runs and compute independent medians', async () => {
  const settings = { ...defaults, direction: 'download', runs: 3 }
  assert.equal(estimate(settings), 43)
  const events = []
  const rows = [{ download: 100, latency: 3 }, { download: 70, latency: 2 }, { download: 90, latency: 4 }]
  let index = 0
  await sequence(settings, event => events.push(event), () => rows[index++], ms => events.push(ms))
  assert.deepEqual(events.map(e => e.phase ?? e), ['pause', 5000, 'pause', 5000, 'complete'])
  assert.deepEqual(events[0].rows, rows.slice(0, 1))
  assert.deepEqual(events.at(-1).rows, rows)
  assert.deepEqual(events.at(-1).results, { download: 90, latency: 3 })
  assert.deepEqual(medians(rows.slice(0, 2)), { download: 85, latency: 2.5 })
})

test('Auto charges Blob construction time and reuses the snapshot after downsizing', async t => {
  let time = 0
  const uploads = []
  const NativeBlob = Blob
  let constructions = 0
  globalThis.Blob = class extends NativeBlob {
    constructor(parts) {
      super(parts)
      constructions++
      time += 400
    }
  }
  t.after(() => { globalThis.Blob = NativeBlob })
  function send(path, status, timeout, body) {
    if (path === 'info') return { json: () => info }
    if (path === 'ping') return
    assert.equal(path, 'upload')
    uploads.push(body)
    return { json() {
      time += 50
      return { receivedBytes: payloadSize(body) }
    } }
  }
  const result = await measure(() => {}, send, () => time,
    { ...defaults, direction: 'upload', duration: 5, warmup: 0 })
  assert.equal(constructions, 1)
  assert.equal(uploads.length, 92)
  assert.ok(uploads[7] instanceof NativeBlob)
  assert.equal(uploads[8].buffer, uploads[0].buffer)
  assert.equal(uploads[8].byteLength, maxAutoBytes / 2)
  assert.ok(uploads.slice(9).every(body => body === uploads[7]))
  assert.equal(result.upload, mbps(uploads.reduce((sum, body) => sum + payloadSize(body), 0), 5000))
})

test('low limits never construct a Blob and construction failure falls back once per run', async t => {
  const NativeBlob = Blob
  t.after(() => { globalThis.Blob = NativeBlob })
  let attempts = 0
  globalThis.Blob = class {
    constructor() { attempts++; throw new Error('Blob unavailable') }
  }
  for (const limit of [maxAutoBytes / 2, maxAutoBytes, maxAutoBytes]) {
    const before = attempts
    const { run, uploads } = fixture({ fast: true, limit })
    await run()
    assert.equal(attempts - before, limit === maxAutoBytes ? 1 : 0)
    assert.equal(uploads.at(-1).length, limit)
    assert.ok(uploads.every(view => view instanceof Uint8Array && view.buffer === uploads[0].buffer))
  }
  globalThis.Blob = undefined
  const { run, uploads } = fixture({ fast: true })
  await run()
  assert.ok(uploads.at(-1) instanceof Uint8Array)
  assert.equal(uploads.at(-1).length, maxAutoBytes)
})

test('failed or aborted full-size uploads are never resent', async () => {
  for (const error of [new Error('POST failed'), new DOMException('Cancelled', 'AbortError')]) {
    const { run, uploads } = fixture({ fast: true, fullError: error })
    await assert.rejects(run(), error)
    assert.equal(uploads.length, 8)
    assert.ok(uploads.at(-1) instanceof Blob)
  }
})

test('HTTP graph uses measured intervals with the final read and no warm-up', async () => {
  const { run, updates } = fixture()
  await run()
  const samples = updates.filter(event => event.interval)
  assert.deepEqual(samples.map(({ phase, interval: { start, end } }) => [phase, start, end]), [
    ['download', 0, 9.999], ['download', 9.999, 10.01], ['upload', 0, 3.5],
    ['upload', 3.5, 7], ['upload', 7, 10.5],
  ])
  assert.equal(samples[1].interval.mbps, mbps(100, 11))
  assert.deepEqual(samples.map(e => e.interval.bytes), [1000, 100, 1000, 1000, 1000])
  assert.deepEqual(updates.find(e => e.pings).pings, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
})
