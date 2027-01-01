/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { format } from './display.jsx'
import { isChinese, runLabel, t } from './i18n.js'
import { wifiSeries } from './wifi-series.js'
import {
  directions, inspect, inspectionStops, metrics, phaseLabel, plotBounds, radio, runDescription, scale, tickLabels, uploadDash,
} from './wifi-chart-model.js'
import './wifi-chart.css'

const viewName = mode => mode === 'comparison' ? t('Comparison', '对比') : t('Timeline', '时间线')
const timeLabel = n => +n.toFixed(2) + ' s'

export function DirectionMark({ direction }) {
  const dashed = direction === 'upload'
  return <svg class="line-key" width="28" height="12" viewBox="0 0 28 12" aria-hidden="true">
    <path d="M0 6H24" stroke="currentColor" stroke-width="2.5" stroke-dasharray={dashed ? uploadDash : undefined} />
    {dashed ? <rect x="20" y="3" width="6" height="6" stroke="currentColor" stroke-width="2" fill="var(--surface)" />
      : <circle cx="24" cy="6" r="3" fill="currentColor" />}
  </svg>
}

function LegendItem({ metric }) {
  const { name, legendPath } = metrics[metric]
  return <>
    {legendPath ? <svg class="metric-mark" viewBox="0 0 22 16" aria-hidden="true">
      <path d={legendPath} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
    </svg> : <DirectionMark direction={metric} />}
    <span>{name}</span>
  </>
}

function Trace({ segment, x, y }) {
  const { points, direction, metric } = segment
  const color = metrics[metric].color
  const dashed = direction === 'upload'
  const rate = directions.includes(metric)
  const first = points[0], last = points.at(-1)
  const path = points.map((p, i) =>
    (i ? 'L' : 'M') + x((p.from + p.to) / 2) + ' ' + y(p.value)).join(' ')
  const d = rate ? 'M' + x(first.from) + ' ' + y(first.value) + ' L' + path.slice(1) +
    ' L' + x(last.to) + ' ' + y(last.value) : path
  const cx = x(last.to), cy = y(last.value)
  return <g data-metric={metric} data-direction={direction} data-run={segment.run} fill="none" stroke={color}>
    {dashed && <path d={d} stroke="var(--surface)" stroke-width="5" stroke-dasharray="10 4" stroke-dashoffset="1" />}
    <path d={d} stroke-width={rate ? 2.5 : 2} stroke-dasharray={dashed ? uploadDash : undefined} stroke-linejoin="round" />
    {dashed ? <rect x={cx - 3} y={cy - 3} width="6" height="6" fill="var(--surface)" stroke-width="2" />
      : <circle cx={cx} cy={cy} r="3" fill={color} stroke="none" />}
  </g>
}

function panel(segments, left, right, top, height, ticks) {
  const axes = [left, right].map(keys => {
    if (!keys.length) return null
    const [low, high] = scale(segments, keys)
    const y = v => top + height * (high - v) / (high - low)
    return { keys, y, labels: tickLabels(low, high, ticks) }
  })
  return { axes, top, height, ticks }
}

function Panel({ data, segments, x, bounds }) {
  const { top, height, ticks, axes } = data
  const { left, right } = bounds
  return <g>
    {Array.from({ length: ticks + 1 }, (_, i) => {
      const y = top + height * i / ticks
      return <line key={i} x1={left} x2={right} y1={y} y2={y} stroke={i === ticks ? 'var(--edge)' : 'var(--line)'} />
    })}
    {axes.map((axis, i) => {
      if (!axis) return null
      const edge = i ? right + 7 : left - 7
      return <g key={i} class="wifi-axis" text-anchor={i ? 'start' : 'end'}>
        <text x={edge} y={top - 12}>{metrics[axis.keys[0]].unit}</text>
        {axis.labels.map((label, j) =>
          <text key={j} x={edge} y={top + height * (1 - j / ticks) + 4}>{label}</text>)}
      </g>
    })}
    {axes.map((axis, side) => axis && <g key={side}>
      {segments.filter(s => axis.keys.includes(s.metric)).map((s, i) =>
        <Trace key={i} segment={s} x={x} y={axis.y} />)}
    </g>)}
  </g>
}

function StageBand({ phases, x }) {
  return <g class="stage-band">
    {phases.map(({ phase, direction, run, from, to }, i) => {
      const width = x(to) - x(from)
      if (width <= 0) return null
      const measuring = phase === 'running' && directions.includes(direction)
      const name = measuring ? (direction === 'upload' ? '↑' : '↓') + run : phaseLabel(phase)
      return <g key={i}>
        <rect x={x(from)} y="4" width={width} height="20" fill={measuring ? 'var(--inset)' : 'var(--hover)'} />
        {measuring && <line x1={x(from)} x2={x(to)} y1="23" y2="23" stroke={metrics[direction].color}
          stroke-width="2" stroke-dasharray={direction === 'upload' ? uploadDash : undefined} />}
        {name && width >= name.length * (isChinese() && !measuring ? 12 : 8) + 6 &&
          <text x={x(from) + width / 2} y="18" text-anchor="middle">{name}</text>}
      </g>
    })}
  </g>
}

function readout(data, time, timeline, direction, visible) {
  if (time == null) return []
  const rows = inspect(data, time, timeline, direction)
  return rows.map(row => {
    const text = []
    if (timeline && row.run) text.push(runLabel(row.run))
    if (row.phase && row.phase !== 'running') text.push(phaseLabel(row.phase) || row.phase)
    if (directions.includes(row.direction)) {
      const rate = row.phase === 'running' && visible.includes(row.direction)
      text.push(metrics[row.direction].name + (rate ? ' ' + format(row.mbps) + ' Mbps' : ''))
    }
    for (const key of radio) {
      if (!visible.includes(key)) continue
      const value = row.wifi?.[key]
      text.push(metrics[key].name + ' ' + (value == null ? '—' : value + ' ' + metrics[key].unit))
    }
    if (Number.isFinite(row.wifi?.frequency)) text.push(row.wifi.frequency + ' MHz')
    return text.join(' · ')
  })
}

export function WiFiChart({ task }) {
  const { spec } = task
  const [mode, setMode] = useState('comparison')
  const [selectedRun, setRun] = useState(null)
  // A first RSSI sample may arrive after mount. Remember explicit
  // preferences but only offer metrics actually present in this task.
  const [enabled, setEnabled] = useState({ download: true, upload: true, rssi: true })
  const [time, setTime] = useState(null)
  const [width, setWidth] = useState(450)
  const container = useRef()
  const timeline = mode === 'timeline'
  const latest = Math.max(1, task.run || 0, task.samples?.at(-1)?.run || 0)
  const run = Math.min(selectedRun ?? latest, latest)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(160, entry.contentRect.width)))
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { setRun(null) }, [task.id, latest])
  useEffect(() => { setTime(null) }, [mode, run, task.id, enabled])
  const data = useMemo(() => wifiSeries(task, mode, run), [task, mode, run])
  const seconds = Math.max(1, data.seconds || spec.duration)
  const available = [...directions.filter(d => spec.direction === 'both' || d === spec.direction),
    ...radio.filter(key => task.wifiSamples?.some(s => Number.isFinite(s.wifi?.[key])))]
  const visible = available.filter(key => enabled[key])
  const segments = data.segments.filter(s => visible.includes(s.metric))
  const left = visible.filter(k => directions.includes(k))
  const right = visible.filter(k => ['rssi', 'noise'].includes(k))
  const links = visible.filter(key => key === 'txRate' || key === 'rxRate')
  const extra = visible.includes('snr') || links.length > 0
  const main = !!(left.length || right.length || !extra)
  const top = timeline ? 52 : 28
  const panels = []
  if (main) panels.push(panel(segments, left, right, top, 144, 4))
  if (extra) panels.push(panel(segments, visible.includes('snr') ? ['snr'] : [], links,
    main ? top + 184 : top, main ? 84 : 144, main ? 2 : 4))
  const bottom = panels.at(-1).top + panels.at(-1).height
  const labels = side => panels.flatMap(p => p.axes[side]?.labels ?? [])
  const bounds = plotBounds(width, seconds, labels(0), labels(1))
  const x = t => bounds.left + (bounds.right - bounds.left) * t / seconds
  const stops = inspectionStops(segments)
  const index = Math.max(0, stops.findLastIndex(t => t <= time))
  const lines = readout(data, time, timeline, spec.direction, visible)
  const stamp = (timeline ? '' : runLabel(run) + ' · ') + timeLabel(time ?? 0)
  const reading = time == null ? '' : [stamp, ...lines].join(' · ')
  function move(event) {
    const pos = event.clientX - event.currentTarget.getBoundingClientRect().left
    if (!stops.length || pos < x(0) - 3 || pos > x(seconds) + 3) return setTime(null)
    const hovered = (pos - x(0)) / (bounds.right - bounds.left) * seconds
    const nearest = stops.reduce((a, b) => Math.abs(b - hovered) < Math.abs(a - hovered) ? b : a)
    setTime(Math.abs(x(nearest) - pos) <= 3 ? nearest : Math.max(0, Math.min(seconds, hovered)))
  }
  return <figure class="speed-chart wifi-chart" ref={container} aria-label={t('Throughput over time', '吞吐量曲线')}
    style={{ '--axis-space': Math.max(bounds.left, width - bounds.right) + 'px' }}>
    <div class="wifi-toolbar">
      <div class="wifi-views" role="group" aria-label={t('Chart view', '图表视图')}>
        {['comparison', 'timeline'].map(key => <button type="button" key={key}
          aria-pressed={mode === key} onClick={() => setMode(key)}>
          {viewName(key)}
        </button>)}
      </div>
      {!timeline && latest > 1 && <select aria-label={t('Chart run', '图表轮次')} value={run} onChange={e => setRun(Number(e.target.value))}>
        {Array.from({ length: latest }, (_, i) => <option key={i} value={i + 1}>{runLabel(i + 1)}</option>)}
      </select>}
    </div>
    <div class="wifi-metrics" role="group" aria-label={t('Visible metrics', '显示指标')}>
      {available.map(key => <button type="button" key={key} aria-pressed={!!enabled[key]}
        style={{ '--trace': metrics[key].color }} data-key={key}
        onClick={() => setEnabled(prev => ({ ...prev, [key]: !prev[key] }))}>
        <LegendItem metric={key} />
      </button>)}
    </div>
    <div class="print-chart-key">{viewName(mode)}{!timeline && ' · ' + runLabel(run)}
      {visible.map(key => <span key={key} style={{ '--trace': metrics[key].color }}><LegendItem metric={key} /></span>)}
    </div>
    <svg role="img" aria-label={timeline ? t('Timeline of all runs', '所有轮次的时间线') : runDescription(run)}
      viewBox={`0 0 ${width} ${bottom + 28}`} onPointerDown={move} onPointerMove={move}
      onPointerLeave={e => { if (e.pointerType !== 'touch') setTime(null) }}>
      {timeline && <StageBand phases={data.phases} x={x} />}
      {panels.map((data, i) => <Panel key={i} data={data} segments={segments} x={x} bounds={bounds} />)}
      {Array.from({ length: bounds.columns + 1 }, (_, i) => <text key={i} text-anchor="middle"
        x={x(i / bounds.columns * seconds)} y={bottom + 20}>{timeLabel(i / bounds.columns * seconds)}</text>)}
      {!segments.length && <text class="no-samples" text-anchor="middle" x={width / 2} y={top + 58}>
        {visible.length ? t('No samples yet', '暂无样本') : t('Select a metric', '请选择指标')}
      </text>}
      {time != null && <line class="plot-cursor" x1={x(time)} x2={x(time)} y1={top} y2={bottom} />}
    </svg>
    {segments.length > 0 && <input class="chart-cursor" type="range" aria-label={t('Inspect chart samples', '查看图表采样值')}
      min="0" max={stops.length - 1} value={index} aria-valuetext={reading || t('First sample', '首个样本')}
      onFocus={() => setTime(stops[0])} onBlur={() => setTime(null)}
      onInput={e => setTime(stops[e.target.value])} />}
    <figcaption class={time > seconds / 2 ? 'left' : 'right'}>{time != null && <><b>{stamp}</b>{lines.map((line, i) => <span key={i}>{line}</span>)}</>}</figcaption>
  </figure>
}
