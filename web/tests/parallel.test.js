import { test } from 'node:test'
import assert from 'node:assert/strict'
import { measure, mbps } from '../src/measure.js'
import { defaults } from '../src/settings.js'

const maxBytes = 8 * 1024 ** 2
const flush = () => new Promise(resolve => setImmediate(resolve))

// Deliver acknowledgements in virtual time, independently of request order.
async function simulate({ width, delay, warmup = 0, blockBytes = 0, maxUploadBytes = maxBytes, fail }) {
  const info = { maxParallelUploads: width, maxUploadBytes, uploadLimitSeconds: 15, downloadLimitSeconds: 75 }
  const pending = [], posts = [], updates = []
  let clock = 0
  function send(path, status, timeout, body, signal) {
    if (path === 'info') return { json: () => info }
    if (path === 'ping') return
    assert.equal(path, 'upload')
    assert.equal(timeout, 15000)
    return new Promise((resolve, reject) => {
      const index = posts.length
      const size = body.size ?? body.byteLength
      const post = { index, size, start: clock, depth: pending.length + 1, signal,
        due: clock + delay(index, clock), resolve, reject }
      posts.push(post)
      pending.push(post)
      signal.addEventListener('abort', () => reject(signal.reason))
    })
  }
  const result = measure(event => updates.push(event), send, () => clock,
    { ...defaults, direction: 'upload', duration: 5, warmup, blockBytes }).catch(error => ({ error }))
  await flush()
  while (pending.length) {
    pending.sort((a, b) => a.due - b.due)
    const post = pending.shift()
    if (post.signal.aborted) continue
    clock = post.due
    if (fail && post.index === 10) fail(post)
    else post.resolve({ json: () => ({ receivedBytes: post.size }) })
    await flush()
  }
  return { posts, updates, ...await result }
}

test('two consecutive fast full Blob acknowledgements unlock the advertised width', async () => {
  for (const width of [2, 3]) {
    const { posts, upload } = await simulate({ width, delay: i => i === 8 ? 100 : 50 })
    // First full-size request at index 7, index 8 resets the fast streak.
    assert.ok(posts.slice(0, 11).every(post => post.depth === 1))
    assert.deepEqual(posts.slice(11, 11 + width).map(post => post.start), Array(width).fill(600))
    assert.equal(Math.max(...posts.map(p => p.depth)), width)
    assert.ok(posts.every(post => post.start < 5000))
    assert.equal(upload, mbps(posts.reduce((sum, p) => sum + p.size, 0), 5000))
  }
})

test('legacy, invalid, fixed, smaller and slow configurations stay serial', async () => {
  for (const config of [{ width: undefined }, { width: 4 }, { width: '3' }, { blockBytes: 1048576 },
    { maxUploadBytes: maxBytes / 2 }, { delay: i => i >= 7 ? 101 : 50 }]) {
    const { posts, upload } = await simulate({ width: 3, delay: () => 50, ...config })
    assert.ok(upload > 0)
    assert.ok(posts.every(post => post.depth === 1))
  }
})

test('refill independently, drain warm-up and include every final ACK in one window', async () => {
  const { posts, updates, upload } = await simulate({ width: 3, warmup: 1, delay: i => [45, 65, 80][i % 3] })
  const start = updates.find(e => e.measuredAt != null).measuredAt
  const warm = posts.filter(p => p.start < 1000)
  assert.equal(start, Math.max(...warm.map(p => p.due)))
  assert.ok(start > 1000)
  const timed = posts.slice(warm.length)
  assert.deepEqual(timed.slice(0, 4).map(p => p.start), [start, start, start, start + 45])
  assert.ok(timed.every(p => p.start < start + 5000))
  const end = Math.max(...timed.map(p => p.due))
  assert.ok(end > start + 5000)
  assert.equal(upload, mbps(timed.length * maxBytes, end - start))
  const live = updates.find(e => e.speed != null)
  assert.ok(live.speed > 0)
})

test('a slow acknowledgement drains siblings, halves the next block and stays serial', async () => {
  const { posts, upload } = await simulate({ width: 3, delay: i => i >= 9 && i < 12 ? 410 + i : 50 })
  assert.equal(posts[12].size, maxBytes / 2)
  assert.equal(posts[12].start, posts[11].due)
  assert.ok(posts.slice(12).every(post => post.depth === 1))
  assert.equal(upload, mbps(posts.reduce((sum, p) => sum + p.size, 0), posts.at(-1).due))
})

test('a failed POST or invalid acknowledgement aborts the remaining requests', async () => {
  for (const fail of [p => p.reject(new Error('POST failed')), p => p.resolve({ json: () => ({ receivedBytes: 3 }) })]) {
    const { posts, upload, error } = await simulate({ width: 3, delay: i => i === 10 ? 25 : 50, fail })
    assert.match(error.message, /POST failed|size mismatch/)
    assert.equal(upload, undefined)
    assert.equal(posts.length, 12)
    assert.ok(posts[9].signal.aborted && posts[11].signal.aborted)
  }
})

test('Auto with no Blob support stays serial even on a fast server', async t => {
  const original = globalThis.Blob
  t.after(() => { globalThis.Blob = original })
  globalThis.Blob = undefined
  const { posts, upload } = await simulate({ width: 3, delay: () => 50 })
  assert.ok(upload > 0)
  assert.ok(posts.every(post => post.depth === 1))
  assert.equal(posts.at(-1).size, maxBytes)
})

test('each in-flight request owns a timeout and expiry aborts its siblings', async t => {
  const timers = new Set()
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    assert.equal(ms, 15000)
    timers.add(callback)
    return callback
  })
  t.mock.method(globalThis, 'clearTimeout', callback => timers.delete(callback))
  const { posts, error } = await simulate({ width: 3, delay: i => i === 10 ? 25 : 50, fail() {
    assert.equal(timers.size, 3)
    const expire = [...timers][1]
    expire()
  } })
  assert.equal(error.name, 'AbortError')
  assert.equal(posts.length, 12)
  assert.ok(posts.slice(-3).every(p => p.signal.aborted))
  assert.equal(timers.size, 0)
})

test('a pause before the first dispatch cannot produce an empty measurement', async () => {
  let clock = 0
  function send(path) {
    if (path === 'info') return { json: () => ({
      maxParallelUploads: 3, maxUploadBytes: maxBytes, uploadLimitSeconds: 15, downloadLimitSeconds: 75,
    }) }
    assert.equal(path, 'ping')
  }
  const run = measure(event => {
    if (event.measuredAt != null) clock += 5001
  }, send, () => clock, { ...defaults, direction: 'upload', warmup: 0, duration: 5 })
  await assert.rejects(run, /No measurable transfer/)
})
