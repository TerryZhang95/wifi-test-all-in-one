import { test } from 'node:test'
import assert from 'node:assert/strict'
import { latencyStats, mbps, measure } from '../src/measure.js'

test('decimal Mbps and HTTP jitter use acquisition order', () => {
  assert.equal(mbps(12500000, 1000), 100)
  assert.deepEqual(latencyStats([10, 14, 11]), { latency: 11, jitter: 3.5 })
})

function fixture({ early, mismatch, fast } = {}) {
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
        return { json: () => ({ maxUploadBytes: fast ? 8388608 : 1000, downloadLimitSeconds: 20, uploadLimitSeconds: 15 }) }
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
        return {
          json() {
            clock += fast ? 50 : uploads.length <= 2 ? 600 : 3500
            return { receivedBytes: mismatch ? data.length - 1 : data.length }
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
  assert.equal(updates.find(e => e.phase === 'upload' && e.speed !== null).speed, mbps(1000, 3500))
})

test('fast uploads reuse one bounded buffer and throttle live updates', async () => {
  const { run, updates, uploads } = fixture({ fast: true })
  await run()
  assert.equal(uploads.at(-1).length, 8388608)
  assert.ok(uploads.every(view => view.buffer === uploads[0].buffer))
  const live = updates.filter(e => e.phase === 'upload' && e.speed !== null)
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
  await assert.rejects(fixture({ mismatch: true }).run(), /size mismatch/)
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
