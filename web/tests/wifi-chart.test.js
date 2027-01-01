import assert from 'node:assert/strict'
import test from 'node:test'
import { language, setLanguage } from '../src/i18n.js'
import {
  directions, inspect, inspectionStops, metrics, phaseLabel, plotBounds, radio, recordDashes, runDescription,
  scale, tickLabels, uploadDash,
} from '../src/wifi-chart-model.js'
import { wifiSeries } from '../src/wifi-series.js'

const at = second => new Date(1760000000000 + second * 1000).toISOString()
const record = {
  startedAt: at(0), savedAt: at(13), spec: { duration: 2, direction: 'both' },
  samples: [
    { startAt: at(1), endAt: at(2), direction: 'download', run: 1, start: 0, end: 1, mbps: 0 },
    { startAt: at(2), endAt: at(3), direction: 'download', run: 1, start: 1, end: 2, mbps: 3001 },
    { startAt: at(4), endAt: at(5), direction: 'upload', run: 1, start: 0, end: 1, mbps: 30 },
  ],
  wifiSamples: [
    { at: at(1.2), phase: 'running', run: 1, direction: 'download', wifi: { rssi: -61, noise: -91, txRate: 1200 } },
    { at: at(4.3), phase: 'running', run: 1, direction: 'upload', wifi: { rssi: -52, snr: -2 } },
    { at: at(5), phase: 'pause', run: 1, wifi: { rssi: -49 } },
    { at: at(10.1), phase: 'running', run: 2, direction: 'download', wifi: { rssi: -46 } },
  ],
}

test('paired readout separates the two signals and leaves missing measurements empty', () => {
  const data = wifiSeries(record, 'comparison')
  const rows = t => inspect(data, t, false, 'both').map(r => [r.direction, r.mbps, r.wifi?.rssi])
  assert.deepEqual(rows(.5), [['download', 0, -61], ['upload', 30, -52]])
  assert.deepEqual(rows(1), [['download', 3001, undefined], ['upload', undefined, undefined]])
  assert.deepEqual(inspectionStops(data.segments), [.2, .3, .5, 1.5])
})

test('keyboard stops include isolated raw observations, without extending them into gaps', () => {
  const data = wifiSeries(record, 'timeline')
  const rows = t => inspect(data, t, true, 'both')
  assert.deepEqual(inspectionStops(data.segments), [1.2, 1.5, 2.5, 4.3, 4.5, 5, 10.1])
  assert.equal(rows(5)[0].phase, 'pause')
  assert.equal(rows(5)[0].wifi.rssi, -49)
  assert.deepEqual(rows(6), [])
  assert.equal(rows(10.1)[0].wifi.rssi, -46)
  assert.equal(rows(10.1)[0].mbps, undefined)
  assert.deepEqual(rows(10.2), [])
})

test('unit-specific axes fit throughput, negative readings and zero without mixing units', () => {
  const { segments } = wifiSeries(record, 'comparison')
  assert.deepEqual(scale(segments, ['download', 'upload']), [0, 3200])
  assert.deepEqual(scale(segments, ['txRate']), [0, 1200])
  const [low, high] = scale(segments, ['rssi', 'noise'])
  assert.ok(low <= -91 && high >= -52 && high < 0)
  assert.ok(scale(segments, ['snr'])[0] <= -2)
  assert.deepEqual(scale([], ['rssi']), [-100, -20])
  const flat = scale([{ metric: 'download', points: [{ value: 0 }] }], ['download'])
  assert.ok(flat[0] === 0 && flat[1] > 0)
})

test('the same legend identifies directions, wireless metrics and stable record indices without color', () => {
  assert.equal(metrics.download.color, 'var(--plot-down)')
  assert.equal(metrics.upload.color, 'var(--plot-up)')
  assert.deepEqual(radio.map(key => [metrics[key].name, metrics[key].color]), [
    ['RSSI', 'var(--plot-rssi)'], ['Noise', 'var(--plot-noise)'],
    ['SNR', 'var(--plot-snr)'], ['Tx Link Rate', 'var(--plot-tx)'], ['Rx Link Rate', 'var(--plot-rx)'],
  ])
  const icons = radio.map(key => metrics[key].legendPath)
  assert.equal(new Set(icons).size, radio.length)
  for (const path of icons) assert.match(path, /^M[0-9]/)
  assert.equal(uploadDash, '8 6')
  assert.deepEqual(recordDashes, ['', '8 3', '2 4', '9 4 2 4'])
})

test('chart labels follow language switches without changing units, directions or raw timeline data', context => {
  const previous = language()
  context.after(() => setLanguage(previous))
  const keys = [...directions, ...radio]
  const phases = ['starting', 'latency', 'warmup', 'pause']
  const names = () => keys.map(key => metrics[key].name)
  const units = () => keys.map(key => metrics[key].unit)
  setLanguage('en')
  const original = wifiSeries(record, 'timeline')
  assert.deepEqual(names(), ['Download', 'Upload', 'RSSI', 'Noise', 'SNR', 'Tx Link Rate', 'Rx Link Rate'])
  setLanguage('zh-Hans')
  assert.deepEqual(names(), ['下载', '上传', 'RSSI', '噪声', 'SNR', '发送链路速率', '接收链路速率'])
  assert.deepEqual(units(), ['Mbps', 'Mbps', 'dBm', 'dBm', 'dB', 'Mbps', 'Mbps'])
  assert.deepEqual(phases.map(phaseLabel), ['连接中', '空闲延迟', '预热', '暂停'])
  assert.match(runDescription(2), /^第 2 轮.*Mbps/)
  assert.deepEqual(wifiSeries(record, 'timeline'), original)
  setLanguage('en')
  assert.deepEqual(names(), ['Download', 'Upload', 'RSSI', 'Noise', 'SNR', 'Tx Link Rate', 'Rx Link Rate'])
  assert.deepEqual(phases.map(phaseLabel), ['Connecting', 'Idle RTT', 'Warm-up', 'Pause'])
  assert.equal(runDescription(2), 'Run 2 throughput in Mbps over measured seconds')
})

test('axes reserve space at both edges and thin time labels when zoomed or narrow', () => {
  const rates = tickLabels(0, 120000, 4)
  const signal = tickLabels(-105, -25, 4)
  assert.deepEqual(rates, ['0', '30000', '60000', '90000', '120000'])
  assert.deepEqual(signal, ['-105', '-85', '-65', '-45', '-25'])
  assert.deepEqual(plotBounds(1440, 30, rates, signal), { left: 56, right: 1394, columns: 4 })
  assert.deepEqual(plotBounds(320, 30, signal, rates), { left: 46, right: 264, columns: 2 })
  assert.deepEqual(plotBounds(180, 900.45, rates, signal), { left: 56, right: 134, columns: 1 })
  assert.equal(plotBounds(360, 1200.45, rates, signal).columns, 2)
})
