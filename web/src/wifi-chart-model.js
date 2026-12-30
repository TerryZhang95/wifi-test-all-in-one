import { wifiAt } from './wifi-series.js'

export const metrics = {
  download: { name: 'Download', color: '#2462d3', unit: 'Mbps' },
  upload: { name: 'Upload', color: '#7743c6', unit: 'Mbps' },
  rssi: { name: 'RSSI', color: '#db6610', unit: 'dBm' },
  noise: { name: 'Noise', color: '#a03265', unit: 'dBm' },
  snr: { name: 'SNR', color: '#007d70', unit: 'dB' },
  txRate: { name: 'Tx Link Rate', color: '#465e95', unit: 'Mbps' },
}

export const directions = ['download', 'upload']
export const radio = ['rssi', 'noise', 'snr', 'txRate']

// Keep the throughput baseline at zero. Signal levels use their own scale,
// with at least 20 dB of range to keep a small fluctuation in perspective.
export function scale(segments, keys) {
  const values = segments.filter(s => keys.includes(s.metric)).flatMap(s => s.points.map(p => p.value)).filter(Number.isFinite)
  if (!values.length) return keys.includes('rssi') || keys.includes('noise') ? [-100, -20] : [0, 100]
  const high = Math.max(...values)
  if (keys.includes('rssi') || keys.includes('noise')) {
    const low = Math.min(...values)
    const step = 5 * Math.max(1, Math.ceil((high - low + 6) / 20))
    const middle = 5 * Math.round((low + high) / 10)
    return [middle - step * 2, middle + step * 2]
  }
  const floor = Math.min(0, 5 * Math.floor(Math.min(...values) / 5))
  const tick = (high - floor || 4) / 4
  const power = 10 ** Math.floor(Math.log10(tick))
  return [floor, floor + Math.ceil(tick / power) * power * 4]
}

// Keep keyboard stops at actual readings, including isolated radio samples
// between transfers. Each rate also has a stop if radio polling failed.
export function inspectionStops(segments) {
  const times = new Set()
  for (const segment of segments) {
    for (const p of segment.points) times.add((p.from + p.to) / 2)
  }
  return [...times].sort((a, b) => a - b)
}

function atTime(interval, time, seconds) {
  return time >= interval.from && (time < interval.to || (time === seconds && time === interval.to))
}

// Throughput is an interval average. Wireless observations are raw readings,
// so never borrow a value across direction, run, or interval boundaries.
export function inspect({ segments, phases, seconds }, time, timeline, direction) {
  const rows = []
  for (const s of segments) {
    if (!directions.includes(s.metric)) continue
    const point = s.points.find(p => atTime(p, time, timeline ? undefined : seconds))
    if (point) rows.push({ direction: s.direction, run: s.run, phase: 'running',
      mbps: point.value, wifi: wifiAt(point, time) })
  }
  if (timeline) {
    if (rows.length) return rows
    const stage = phases.find(p => p.from === time || atTime(p, time)) ??
      phases.find(p => p.to === time && time === seconds)
    if (!stage) return []
    const closest = segments.filter(s => radio.includes(s.metric) && s.run === stage.run && s.direction === stage.direction)
      .flatMap(s => s.points)
      .filter(p => p.phase === stage.phase && p.from >= stage.from && p.from <= stage.to && Math.abs(time - p.from) <= .5)
      .sort((a, b) => Math.abs(a.from - time) - Math.abs(b.from - time))[0]
    return [{ ...stage, wifi: closest?.wifi }]
  }
  return directions.filter(d => direction === 'both' || d === direction)
    .map(d => rows.find(row => row.direction === d) ?? { direction: d })
}
