import { pairSamples } from './wifi-series.js'

// One row per association, plus every unmatched point. Indices refer to the
// original arrays (one-based), so a second radio reading in the same interval
// never counts as an extra throughput measurement.
const headings = [
  'protocol', 'path', 'path_changed', 'run', 'direction', 'phase',
  'interval_id', 'start_at', 'end_at', 'start_s', 'end_s', 'mbps', 'sender',
  'wifi_id', 'wifi_at', 'rssi_dbm', 'noise_dbm', 'snr_db', 'tx_rate_mbps',
  'phy', 'band', 'channel', 'width_mhz', 'frequency_mhz', 'rx_rate_mbps', 'wifi_source', 'path_source',
]

function cell(value) {
  if (value == null) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  // Local history files can be edited outside the app. Keep untrusted text
  // literal in spreadsheet readers without changing negative numeric readings.
  let text = String(value)
  if (/^\s*[=+@-]/.test(text)) text = "'" + text
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text
}

const indices = points => new Map((points ?? []).map((p, i) => [p, i + 1]))

export function samplesCSV(task) {
  const rates = indices(task.samples)
  const radios = indices(task.wifiSamples)
  const lines = [headings.join(',')]
  for (const { sample: s, wifiSample: w } of pairSamples(task)) {
    const radio = w?.wifi
    lines.push([
      task.spec.protocol || 'tcp', task.selfTest ? 'Local Self-Test' : task.path, task.pathChanged,
      s?.run ?? w?.run, s?.direction ?? w?.direction, s ? 'running' : w?.phase,
      rates.get(s), s?.startAt, s?.endAt, s?.start, s?.end, s?.mbps, s?.sender,
      radios.get(w), w?.at, radio?.rssi, radio?.noise, radio?.snr, radio?.txRate,
      radio?.phy, radio?.band, radio?.channel, radio?.width,
      radio?.frequency, radio?.rxRate, radio?.source, task.pathSource,
    ].map(cell).join(','))
  }
  return lines.join('\r\n') + '\r\n'
}
