(async (mode, source) => {
  // This expression runs on the benchmark origin. Only the worker performs transfers.
  window.__result = null
  await new Promise(resolve => setTimeout(resolve, 800))
  const started = performance.now()
  const base = location.href
  let worker, url, poll, watchdog

  function protocols() {
    const entries = performance.getEntriesByType('resource')
    return [...new Set(entries.filter(e => ['fetch', 'xmlhttprequest'].includes(e.initiatorType))
      .map(e => e.nextHopProtocol || 'unknown'))]
  }

  async function wifi(base, single) {
    const original = self.fetch.bind(self)
    const blocks = {}, warmupBlocks = {}
    let measuredAt, lastTime, firstPost
    let active = 0, peak = 0, confirmed = 0, lastStartMs
    self.fetch = async (path, options) => {
      const target = new URL(path, base)
      if (path === '/api/info' && single) {
        // Replay the legacy capability set even when the server supports parallel uploads.
        const response = await original(target, options)
        if (!response.ok) return response
        const info = await response.json()
        delete info.maxParallelUploads
        return new Response(JSON.stringify(info), { headers: response.headers })
      }
      if (path === '/api/upload') {
        firstPost ??= performance.now()
        const counts = measuredAt == null ? warmupBlocks : blocks
        const body = options.body
        const key = body instanceof Blob ? 'Blob:' + body.size : 'Uint8Array:' + body.byteLength
        counts[key] = (counts[key] || 0) + 1
        if (measuredAt != null) {
          lastStartMs = performance.now() - measuredAt
          peak = Math.max(peak, ++active)
          const response = await original(target, options)
          const read = response.json.bind(response)
          response.json = async () => {
            const ack = await read()
            confirmed += ack.receivedBytes
            active--
            return ack
          }
          return response
        }
      }
      return original(target, options)
    }
    const config = { ...defaults, direction: 'upload' }
    const results = await measure(event => {
      if (event.measuredAt != null) measuredAt = event.measuredAt
    }, undefined, () => (lastTime = performance.now()), config)
    const bytes = Object.entries(blocks).reduce((sum, [key, n]) => sum + Number(key.split(':')[1]) * n, 0)
    const elapsedMs = lastTime - measuredAt
    if (active || bytes !== confirmed || !bytes || Math.abs(mbps(bytes, elapsedMs) - results.upload) > 0.001) throw Error('Upload accounting mismatch')
    return { ...results, elapsedMs, blocks, all8MiBBlob: Object.keys(blocks).length === 1 && !!blocks['Blob:8388608'],
      stats: { warmupBlocks, warmupMs: measuredAt - firstPost, bytes, confirmed, peak, lastStartMs }, protocols: protocols() }
  }

  async function transport(base, mode) {
    const endpoint = new URL('/api/upload', base)
    const body = new Blob([new Uint8Array(8 * 1024 ** 2)])
    const type = 'application/octet-stream'
    const now = () => performance.now()
    const timeout = 15000
    function xhr(progress) {
      return new Promise((resolve, reject) => {
        const req = new XMLHttpRequest()
        req.open('POST', endpoint)
        req.timeout = timeout
        req.setRequestHeader('Content-Type', type)
        req.upload.onprogress = event => progress(event.loaded)
        req.onerror = req.ontimeout = req.onabort = event => reject(Error('XHR ' + event.type))
        req.onload = () => resolve({ status: req.status, text: req.responseText })
        req.send(body)
      })
    }
    async function fetchPost() {
      const response = await fetch(endpoint, {
        method: 'POST', body, headers: { 'Content-Type': type }, mode: 'same-origin',
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout),
      })
      return { status: response.status, text: await response.text() }
    }

    async function phase(duration) {
      const start = now()
      const deadline = start + duration
      let bytes = 0, confirmedAtCutoff = 0, progressAtCutoff = 0, progressBytes = 0
      let end = start, lastStart, lastProgress, lastProgressMs, lastProgressAtCutoff
      let progressEvents = 0, completedProgress = 0
      do {
        lastStart = now()
        lastProgress = lastProgressAtCutoff = 0
        lastProgressMs = null
        const response = mode === 'fetch' ? await fetchPost() : await xhr(loaded => {
          const time = now()
          progressEvents++
          lastProgressMs = time - start
          progressBytes += loaded - lastProgress
          lastProgress = loaded
          if (time <= deadline) {
            lastProgressAtCutoff = loaded
            progressAtCutoff = progressBytes
          }
        })
        if (response.status !== 200 || JSON.parse(response.text).receivedBytes !== body.size) {
          throw Error('Invalid ' + mode + ' acknowledgement, HTTP ' + response.status)
        }
        end = now()
        bytes += body.size
        if (lastProgress === body.size) completedProgress++
        if (end <= deadline) confirmedAtCutoff = bytes
      } while (end < deadline)
      const stats = { bytes, requests: bytes / body.size, elapsedMs: end - start,
        cutoffMs: duration, confirmedAtCutoff, confirmedAfterCutoff: bytes - confirmedAtCutoff,
        extraWaitMs: end - deadline, lastStartMs: lastStart - start }
      if (mode === 'xhr') Object.assign(stats, { progressEvents, completedProgress, progressBytes,
        progressAtCutoff, lastProgressAtCutoff, lastProgressMs, lastProgress,
        progressAfterCutoff: progressBytes - progressAtCutoff })
      return stats
    }
    const warmup = await phase(1000)
    const stats = await phase(10000)
    return { upload: stats.bytes * 8 / stats.elapsedMs / 1000, elapsedMs: stats.elapsedMs, warmup, stats,
      blocks: { ['Blob:' + body.size]: stats.requests }, protocols: protocols() }
  }

  function libre(base) {
    // The stock classic script exposes its effective settings and test status in the
    // same global lexical environment. Keep its rate calculation and scheduling intact.
    const stats = {}
    const open = XMLHttpRequest.prototype.open
    const send = XMLHttpRequest.prototype.send
    const interval = self.setInterval.bind(self)
    XMLHttpRequest.prototype.open = function(method, path, ...args) {
      const destination = new URL(path, base)
      if (destination.origin !== new URL(base).origin) throw Error('Expected a local test endpoint')
      return open.call(this, method, destination.href, ...args)
    }
    XMLHttpRequest.prototype.send = function(body) {
      const uploading = testState === 3
      const s = stats[uploading ? 'upload' : 'download']
      if (s && (uploading || testState === 1)) {
        s.started++
        s.peakXHR = Math.max(s.peakXHR, ++s.active)
        if (uploading) s.blocks[body.size] = (s.blocks[body.size] || 0) + 1
        let previous = 0
        const target = uploading ? this.upload : this
        target.addEventListener('progress', event => {
          s.progressBytes += Math.max(0, event.loaded - previous)
          previous = event.loaded
        })
        let responseStatus
        this.addEventListener('readystatechange', () => {
          if (this.readyState === 4) responseStatus = this.status
        })
        this.addEventListener('loadend', () => {
          s.active--
          const status = responseStatus || 'aborted'
          s.responses[status] = (s.responses[status] || 0) + 1
        })
        this.addEventListener('error', () => s.errors++)
        this.addEventListener('timeout', () => s.errors++)
      }
      return send.call(this, body)
    }

    self.setInterval = (tick, delay, ...args) => {
      if (testState !== 1 && testState !== 3) return interval(tick, delay, ...args)
      const uploading = testState === 3
      const start = performance.now()
      const s = stats[uploading ? 'upload' : 'download'] = {
        started: 0, active: 0, peakXHR: 0, blocks: {}, responses: {}, errors: 0, progressBytes: 0,
        warmupMs: 0, warmupBytes: 0, tickMs: delay,
      }
      // The last tick without a reading is the worker's reset boundary, provided
      // some data arrived. A zero-byte grace period leaves the original clock running.
      return interval(() => {
        const time = performance.now() - start
        tick(...args)
        if (!(uploading ? ulStatus : dlStatus)) {
          if (s.progressBytes) {
            s.warmupMs = time
            s.warmupBytes = s.progressBytes
          }
        } else {
          s.elapsedMs = time - s.warmupMs
          s.bytes = s.progressBytes - s.warmupBytes
        }
      }, delay)
    }

    importScripts(new URL('speedtest_worker.js?r=' + Math.random(), base).href)
    self.addEventListener('message', event => {
      if (event.data !== 'status' || testState < 4) return
      const out = { settings, stats, protocols: protocols(), elapsedMs: stats.upload?.elapsedMs }
      postMessage(out)
    })
  }

  try {
    const ls = ['lsDefault', 'ls1', 'ls3'].includes(mode)
    let code, overrides, settingsFile
    if (ls) {
      const response = await fetch('settings.json', { cache: 'no-store', mode: 'same-origin' })
      if (!response.ok) throw Error('settings.json HTTP ' + response.status)
      settingsFile = await response.json()
      // Docker serves both designs. Classic configures Speedtest directly and
      // does not load settings.json. Record that file separately for provenance.
      if (!window.s?._settings || window.SPEEDTEST_SERVERS?.length !== 0) throw Error('Expected standalone Classic')
      overrides = { ...window.s._settings }
      overrides.telemetry_level = 'off'
      overrides.test_order = (overrides.test_order || 'IP_D_U').replace(/I/ig, '')
      if (mode !== 'lsDefault') Object.assign(overrides, {
        test_order: 'U', xhr_ulMultistream: mode === 'ls1' ? 1 : 3, xhr_ul_blob_megabytes: 8,
        time_auto: false, time_ulGraceTime: 1, time_ul_max: 10, overheadCompensationFactor: 1,
      })
      code = '(' + libre + ')(' + JSON.stringify(base) + ')'
    } else {
      if (['wifi1', 'wifiAuto'].includes(mode) && source) {
        code = source + '\n;(' + wifi + ')(' + JSON.stringify(base) + ',' + (mode === 'wifi1') + ')'
      } else if (mode === 'fetch' || mode === 'xhr') {
        code = '(' + transport + ')(' + JSON.stringify(base) + ',' + JSON.stringify(mode) + ')'
      } else throw Error('Unknown mode or missing WiFi Test source')
      code += '.then(value => postMessage(value), error => postMessage({error:String(error)}))'
    }
    url = URL.createObjectURL(new Blob([String(protocols), '\n;', code], { type: 'text/javascript' }))
    worker = new Worker(url, { type: ls ? 'classic' : 'module' })
    const result = await new Promise((resolve, reject) => {
      watchdog = setTimeout(() => reject(Error('Worker timeout')), 75000)
      worker.onerror = event => reject(Error(event.message + ' at line ' + event.lineno))
      worker.onmessageerror = () => reject(Error('Unreadable worker response'))
      let status
      worker.onmessage = ({ data }) => {
        if (!ls) return resolve(data)
        if (typeof data === 'string') {
          status = JSON.parse(data)
          return
        }
        const upload = Number(status.ulStatus)
        const download = Number(status.dlStatus)
        const result = { ...data, status, overrides, settingsFile, upload }
        if (mode === 'lsDefault') {
          result.download = download
          result.display = { upload: window.format(upload), download: window.format(download) }
        }
        const s = data.stats.upload
        const cfg = data.settings
        if (status.testState !== 4 || !(upload > 0) || !s?.bytes || cfg.useMebibits || cfg.telemetry_level ||
          (mode === 'lsDefault' && !(download > 0)) || Object.values(data.stats).some(phase =>
            phase.errors || Object.keys(phase.responses).some(http => http !== 'aborted' && !/^2/.test(http)))) {
          result.error = 'LibreSpeed transfer failed'
        } else if (s.peakXHR !== cfg.xhr_ulMultistream || Object.keys(s.blocks).some(n => Number(n) !== cfg.xhr_ul_blob_megabytes * 1048576) ||
          (mode !== 'lsDefault' && Object.keys(overrides).some(k => k !== 'telemetry_level' && cfg[k] !== overrides[k]))) {
          result.error = 'LibreSpeed settings mismatch'
        }
        resolve(result)
      }
      if (ls) {
        worker.postMessage('start ' + JSON.stringify(overrides))
        poll = setInterval(() => worker.postMessage('status'), 200)
      }
    })
    window.__result = { mode, wallMs: performance.now() - started, ...result }
  } catch (error) {
    window.__result = { mode, error: String(error), wallMs: performance.now() - started }
  } finally {
    clearInterval(poll)
    clearTimeout(watchdog)
    worker?.terminate()
    if (url) URL.revokeObjectURL(url)
  }
})
