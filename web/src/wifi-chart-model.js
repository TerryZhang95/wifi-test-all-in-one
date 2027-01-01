import { runLabel, t } from './i18n.js'
import { directions as directionNames } from './settings.js'
import { wifiAt } from './wifi-series.js'

export const metrics = {
  download: { get name() { return directionNames.download }, color: 'var(--plot-down)', unit: 'Mbps' },
  upload: { get name() { return directionNames.upload }, color: 'var(--plot-up)', unit: 'Mbps' },
  rssi: { name: 'RSSI', color: 'var(--plot-rssi)', legendPath: 'M3 13v-2m5 2V8m5 5V5m5 8V2', unit: 'dBm' },
  noise: { get name() { return t('Noise', '噪声') }, color: 'var(--plot-noise)', legendPath: 'M1 8h3l2-5 3 10 3-8 3 6 2-3h4', unit: 'dBm' },
  snr: { name: 'SNR', color: 'var(--plot-snr)', legendPath: 'M4 2h14M4 14h14M11 4v8M8 6l3-3 3 3M8 10l3 3 3-3', unit: 'dB' },
  rxRate: { get name() { return t('Rx Link Rate', '接收链路速率') }, color: 'var(--plot-rx)', legendPath: 'M9 3l-5 5 5 5m9-10-5 5 5 5', unit: 'Mbps' },
  txRate: { get name() { return t('Tx Link Rate', '发送链路速率') }, color: 'var(--plot-tx)', legendPath: 'M5 3l5 5-5 5m8-10 5 5-5 5', unit: 'Mbps' },
}

export const directions = ['download', 'upload']
export const radio = ['rssi', 'noise', 'snr', 'txRate', 'rxRate']

export const uploadDash = '8 6'
export const recordDashes = ['', '8 3', '2 4', '9 4 2 4']

export function runDescription(run) {
  return runLabel(run) + t(' throughput in Mbps over measured seconds', '的吞吐量曲线（Mbps），横轴为测量时间（秒）')
}

export function phaseLabel(phase) {
  switch (phase) {
    case 'pause': return t('Pause', '暂停')
    case 'latency': return t('Idle RTT', '空闲延迟')
    case 'warmup': return t('Warm-up', '预热')
    case 'starting': return t('Connecting', '连接中')
  }
}

export function tickLabels(low, high, count) {
  return Array.from({ length: count + 1 }, (_, i) =>
    Number((low + (high - low) * i / count).toPrecision(4)).toString())
}

// Allow eight pixels per tabular digit plus an inset. Thin out time labels
// on small plots, never the measured intervals or cursor positions.
export function plotBounds(width, seconds, leftTicks, rightTicks = []) {
  const margin = ticks => Math.max(46, ...ticks.map(s => s.length * 8 + 8))
  const left = margin(leftTicks), right = width - margin(rightTicks)
  const labelWidth = (+seconds.toFixed(2) + ' s').length * 8 + 8
  let columns = width < 350 ? 2 : 4
  while (columns > 1 && (right - left) / columns < Math.max(48, labelWidth)) columns /= 2
  return { left, right, columns }
}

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
