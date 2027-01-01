// Parse Go RFC3339Nano before matching. Date.parse alone truncates to
// milliseconds and can move a reading onto the wrong side of a boundary.
function timestamp(value) {
  if (typeof value !== 'string') return null
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)$/.exec(value)
  if (!match || match[1] === '0001-01-01T00:00:00') return null
  // Some engines silently normalize malformed dates like February 30.
  const local = new Date(match[1] + 'Z')
  if (!Number.isFinite(local.valueOf()) || local.toISOString().slice(0, 19) !== match[1]) return null
  const ms = Date.parse(match[1] + match[3])
  if (!Number.isFinite(ms)) return null
  // A fixed-width UTC key preserves nanosecond ordering even in WebViews
  // without BigInt. Subtract whole seconds before adding fractional time.
  return new Date(ms).toISOString().slice(0, -5) + (match[2] ?? '').padEnd(9, '0')
}

function elapsed(at, origin) {
  const whole = Date.parse(at.slice(0, -9) + 'Z') - Date.parse(origin.slice(0, -9) + 'Z')
  return (whole * 1e6 + Number(at.slice(-9)) - Number(origin.slice(-9))) / 1e9
}
const byTime = (a, b) => a.at === b.at ? 0 : a.at == null || (b.at != null && a.at > b.at) ? 1 : -1
const validTime = row => row.at != null && row.until != null && row.at < row.until
const direction = d => d === 'upload' || d === 'download'

function align(task) {
  const rates = (task.samples ?? []).map(sample => ({
    sample, at: timestamp(sample.startAt), until: timestamp(sample.endAt), matches: [],
  })).sort(byTime)
  const radio = (task.wifiSamples ?? []).map(wifiSample => ({
    wifiSample, at: timestamp(wifiSample.at),
  })).sort(byTime)
  for (const row of radio) {
    const { run, direction: dir, phase } = row.wifiSample
    if (row.at == null || phase !== 'running' || !direction(dir) || !Number.isInteger(run) || run < 1) continue
    const candidates = rates.filter(r => r.sample.run === run && r.sample.direction === dir &&
      validTime(r) && r.at <= row.at && row.at < r.until)
    // An edited record might contain overlapping intervals. Avoid guessing.
    if (candidates.length !== 1) continue
    candidates[0].matches.push(row)
    row.matched = true
  }
  return { rates, radio }
}

// CSV is lossless. An interval may have several readings, and a radio sample
// outside an interval still has its own row. Never synthesize legacy dates.
export function pairSamples(task) {
  const { rates, radio } = align(task)
  const rows = []
  for (const { at, sample, matches } of rates) {
    if (!matches.length) rows.push({ at, sample, wifiSample: null })
    for (const row of matches) rows.push({ at: row.at, sample, wifiSample: row.wifiSample })
  }
  for (const { at, matched, wifiSample } of radio) {
    if (!matched) rows.push({ at, sample: null, wifiSample })
  }
  return rows.sort(byTime).map(({ sample, wifiSample }) => ({ sample, wifiSample }))
}

export function canTimeline(task) {
  return timestamp(task.startedAt) != null && (task.timeline === true ||
    task.samples?.some(s => validTime({ at: timestamp(s.startAt), until: timestamp(s.endAt) })) ||
    task.wifiSamples?.some(s => s.phase && timestamp(s.at) != null) || false)
}

// Only consider readings belonging to this very interval. Keep the whole
// nearest reading together instead of filling fields from other instants.
export function wifiAt(point, time = (point.from + point.to) / 2) {
  let nearest
  for (const s of point.wifiSamples ?? []) {
    if (!nearest || Math.abs(s.from - time) < Math.abs(nearest.from - time)) nearest = s
  }
  return nearest?.wifi
}

function reading(row, from) {
  const { direction = '', run = 0, phase = '', wifi } = row.wifiSample
  return { from, to: from, direction, run, phase, wifi }
}

// Native readings arrive once per second. Split a series on a missing field,
// a skipped poll, a direction/run change or a gap in measured intervals.
function radioSegments(signals, segments) {
  for (const metric of ['rssi', 'noise', 'snr', 'txRate', 'rxRate']) {
    let segment, last
    for (const p of signals) {
      const value = p.wifi?.[metric]
      if (!Number.isFinite(value)) {
        segment = null
        continue
      }
      if (!segment || p.run !== last.run || p.direction !== last.direction ||
          p.phase !== last.phase || p.from - last.from > 1.5 || p.breakBefore) {
        segment = { metric, direction: p.direction, run: p.run, points: [] }
        segments.push(segment)
      }
      segment.points.push({ ...p, value })
      last = p
    }
  }
}

// Transfer boundaries come from the engine. For other phases use only
// observed labels, without spanning absent polls or overriding a transfer.
function phaseBands(intervals, signals, seconds) {
  const events = [...intervals]
  for (const p of signals) {
    if (!p.phase || intervals.some(r => r.from <= p.from && p.from < r.to)) continue
    events.push({ from: p.from, phase: p.phase, run: p.run, direction: p.direction })
  }
  events.sort((a, b) => a.from - b.from)
  const phases = []
  for (const [i, event] of events.entries()) {
    const next = events[i + 1]?.from ?? seconds
    const to = event.to ?? (next - event.from <= 1.5 ? next : event.from)
    const prev = phases.at(-1)
    if (prev && prev.direction === event.direction && prev.run === event.run &&
        prev.phase === event.phase && prev.to === event.from) prev.to = to
    else phases.push({ ...event, to })
  }
  return phases
}

export function wifiSeries(task, mode, run = 1) {
  const timeline = mode === 'timeline'
  if (timeline && !canTimeline(task)) return { seconds: 0, segments: [], phases: [] }
  const { rates, radio } = align(task)
  const origin = timestamp(task.startedAt)
  const end = timestamp(task.savedAt)
  const segments = [], intervals = [], signals = []
  let seconds = timeline ? (end != null ? Math.max(0, elapsed(end, origin)) : 0) : task.spec.duration
  if (timeline) {
    for (const row of radio) {
      if (row.at == null || row.at < origin) continue
      const from = elapsed(row.at, origin)
      signals.push(reading(row, from))
      seconds = Math.max(seconds, from)
    }
  } else {
    rates.sort((a, b) => Number(a.sample.direction === 'upload') - Number(b.sample.direction === 'upload') ||
      a.sample.start - b.sample.start)
  }
  let segment, previous
  for (const row of rates) {
    const { sample, at, until, matches } = row
    const dir = sample.direction
    if (!direction(dir) || !Number.isFinite(sample.mbps) || sample.mbps < 0) continue
    if (task.spec.direction !== 'both' && task.spec.direction !== dir) continue
    if (timeline ? !validTime(row) || at < origin : sample.run !== run) continue
    const from = timeline ? elapsed(at, origin) : sample.start
    const to = timeline ? elapsed(until, origin) : Math.min(seconds, sample.end)
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || from >= to) continue
    const split = !segment || segment.run !== sample.run || segment.direction !== dir || from - previous.to > .01
    if (split) {
      segment = { metric: dir, direction: dir, run: sample.run, points: [] }
      segments.push(segment)
    } else if (to <= previous.to) continue
    if (timeline) {
      seconds = Math.max(seconds, to)
      intervals.push({ from, to, direction: dir, run: sample.run, phase: 'running' })
    }
    const wifiSamples = matches.map(row => reading(row,
      timeline ? elapsed(row.at, origin) : from + elapsed(row.at, at))).filter(p => p.from < to)
    if (!timeline && wifiSamples.length) {
      wifiSamples[0].breakBefore = split || !previous.wifiSamples.length
      signals.push(...wifiSamples)
    }
    previous = { from, to, value: sample.mbps, wifiSamples }
    segment.points.push(previous)
  }
  radioSegments(signals, segments)
  return { seconds, segments, phases: timeline ? phaseBands(intervals, signals, seconds) : [] }
}
