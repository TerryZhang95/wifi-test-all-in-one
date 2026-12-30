/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { format } from './display.jsx'
import { wifiSeries } from './wifi-series.js'
import { directions, inspect, inspectionStops, metrics, plotBounds, radio, scale, tickLabels, uploadDash } from './wifi-chart-model.js'
import './wifi-chart.css'

const phaseNames = { pause: 'Pause', latency: 'Idle RTT', warmup: 'Warm-up', starting: 'Connecting' }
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
  const { name, mark } = metrics[metric]
  return <>
    {mark ? <span class="metric-mark" aria-hidden="true">{mark}</span> : <DirectionMark direction={metric} />}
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
  // Reserve the endpoints and only label radio traces where the letter fits.
  const occupied = []
  const traces = []
  for (const axis of axes) {
    if (!axis) continue
    for (const segment of segments.filter(s => axis.keys.includes(s.metric))) {
      const p = segment.points.at(-1)
      const end = { x: x(p.to), y: axis.y(p.value) }
      occupied.push(end)
      traces.push({ segment, y: axis.y, end })
    }
  }
  const tags = []
  for (const { segment, end } of traces) {
    const { mark } = metrics[segment.metric]
    if (!mark || right - left < 150 || tags.some(t => t.metric === segment.metric)) continue
    const tx = end.x - 12
    if (tx < left + 8 || occupied.some(p => Math.abs(p.x - tx) < 11 && Math.abs(p.y - end.y) < 15)) continue
    tags.push({ metric: segment.metric, x: tx, y: end.y, mark })
    occupied.push({ x: tx, y: end.y })
  }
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
    {traces.map(({ segment, y }, i) => <Trace key={i} segment={segment} x={x} y={y} />)}
    {tags.map(tag => <text key={tag.metric} class="trace-tag" x={tag.x} y={tag.y + 4} text-anchor="middle">{tag.mark}</text>)}
  </g>
}

function StageBand({ phases, x }) {
  return <g class="stage-band">
    {phases.map(({ phase, direction, run, from, to }, i) => {
      const width = x(to) - x(from)
      if (width <= 0) return null
      const measuring = phase === 'running' && directions.includes(direction)
      const name = measuring ? (direction === 'upload' ? '↑' : '↓') + run : phaseNames[phase]
      return <g key={i}>
        <rect x={x(from)} y="4" width={width} height="20" fill={measuring ? 'var(--inset)' : 'var(--hover)'} />
        {measuring && <line x1={x(from)} x2={x(to)} y1="23" y2="23" stroke={metrics[direction].color}
          stroke-width="2" stroke-dasharray={direction === 'upload' ? uploadDash : undefined} />}
        {name && width >= name.length * 8 + 6 &&
          <text x={x(from) + width / 2} y="18" text-anchor="middle">{name}</text>}
      </g>
    })}
  </g>
}

function readout(data, time, timeline, direction, enabled) {
  if (time == null) return []
  const rows = inspect(data, time, timeline, direction)
  return rows.map(row => {
    const text = []
    if (timeline && row.run) text.push('Run ' + row.run)
    if (row.phase && row.phase !== 'running') text.push(phaseNames[row.phase] || row.phase)
    if (directions.includes(row.direction)) {
      const rate = row.phase === 'running' && enabled[row.direction]
      text.push(metrics[row.direction].name + (rate ? ' ' + format(row.mbps) + ' Mbps' : ''))
    }
    for (const key of radio) {
      if (!enabled[key]) continue
      const value = row.wifi?.[key]
      text.push(metrics[key].name + ' ' + (value == null ? '—' : value + ' ' + metrics[key].unit))
    }
    return text.join(' · ')
  })
}

export function WiFiChart({ task }) {
  const { spec } = task
  const [mode, setMode] = useState('comparison')
  const [selectedRun, setRun] = useState(null)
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
  const available = [...directions.filter(d => spec.direction === 'both' || d === spec.direction), ...radio]
  const visible = available.filter(key => enabled[key])
  const segments = data.segments.filter(s => visible.includes(s.metric))
  const left = visible.filter(k => directions.includes(k))
  const right = visible.filter(k => ['rssi', 'noise'].includes(k))
  const extra = visible.includes('snr') || visible.includes('txRate')
  const main = !!(left.length || right.length || !extra)
  const top = timeline ? 52 : 28
  const panels = []
  if (main) panels.push(panel(segments, left, right, top, 144, 4))
  if (extra) panels.push(panel(segments, enabled.snr ? ['snr'] : [], enabled.txRate ? ['txRate'] : [],
    main ? top + 184 : top, main ? 84 : 144, main ? 2 : 4))
  const bottom = panels.at(-1).top + panels.at(-1).height
  const labels = side => panels.flatMap(p => p.axes[side]?.labels ?? [])
  const bounds = plotBounds(width, seconds, labels(0), labels(1))
  const x = t => bounds.left + (bounds.right - bounds.left) * t / seconds
  const stops = inspectionStops(segments)
  const index = Math.max(0, stops.findLastIndex(t => t <= time))
  const lines = readout(data, time, timeline, spec.direction, enabled)
  const stamp = (timeline ? '' : 'Run ' + run + ' · ') + timeLabel(time ?? 0)
  const reading = time == null ? '' : [stamp, ...lines].join(' · ')
  function move(event) {
    const pos = event.clientX - event.currentTarget.getBoundingClientRect().left
    if (!stops.length || pos < x(0) - 3 || pos > x(seconds) + 3) return setTime(null)
    const hovered = (pos - x(0)) / (bounds.right - bounds.left) * seconds
    const nearest = stops.reduce((a, b) => Math.abs(b - hovered) < Math.abs(a - hovered) ? b : a)
    setTime(Math.abs(x(nearest) - pos) <= 3 ? nearest : Math.max(0, Math.min(seconds, hovered)))
  }
  return <figure class="speed-chart wifi-chart" ref={container} aria-label="Throughput over time"
    style={{ '--axis-space': Math.max(bounds.left, width - bounds.right) + 'px' }}>
    <div class="wifi-toolbar">
      <div class="wifi-views" role="group" aria-label="Chart view">
        {['comparison', 'timeline'].map(key => <button type="button" key={key}
          aria-pressed={mode === key} onClick={() => setMode(key)}>
          {key === 'comparison' ? 'Comparison' : 'Timeline'}
        </button>)}
      </div>
      {!timeline && latest > 1 && <select aria-label="Chart run" value={run} onChange={e => setRun(Number(e.target.value))}>
        {Array.from({ length: latest }, (_, i) => <option key={i} value={i + 1}>Run {i + 1}</option>)}
      </select>}
    </div>
    <div class="wifi-metrics" role="group" aria-label="Visible metrics">
      {available.map(key => <button type="button" key={key} aria-pressed={!!enabled[key]}
        style={{ '--trace': metrics[key].color }} data-key={key}
        onClick={() => setEnabled(prev => ({ ...prev, [key]: !prev[key] }))}>
        <LegendItem metric={key} />
      </button>)}
    </div>
    <div class="print-chart-key">{timeline ? 'Timeline' : 'Comparison · Run ' + run}
      {visible.map(key => <span key={key} style={{ '--trace': metrics[key].color }}><LegendItem metric={key} /></span>)}
    </div>
    <svg role="img" aria-label={timeline ? 'Timeline of all runs' : 'Run ' + run + ' throughput in Mbps over measured seconds'}
      viewBox={`0 0 ${width} ${bottom + 28}`} onPointerDown={move} onPointerMove={move}
      onPointerLeave={e => { if (e.pointerType !== 'touch') setTime(null) }}>
      {timeline && <StageBand phases={data.phases} x={x} />}
      {panels.map((data, i) => <Panel key={i} data={data} segments={segments} x={x} bounds={bounds} />)}
      {Array.from({ length: bounds.columns + 1 }, (_, i) => <text key={i} text-anchor="middle"
        x={x(i / bounds.columns * seconds)} y={bottom + 20}>{timeLabel(i / bounds.columns * seconds)}</text>)}
      {!segments.length && <text class="no-samples" text-anchor="middle" x={width / 2} y={top + 58}>
        {visible.length ? 'No samples yet' : 'Select a metric'}
      </text>}
      {time != null && <line class="plot-cursor" x1={x(time)} x2={x(time)} y1={top} y2={bottom} />}
    </svg>
    {segments.length > 0 && <input class="chart-cursor" type="range" aria-label="Inspect chart samples"
      min="0" max={stops.length - 1} value={index} aria-valuetext={reading || 'First sample'}
      onFocus={() => setTime(stops[0])} onBlur={() => setTime(null)}
      onInput={e => setTime(stops[e.target.value])} />}
    <figcaption class={time > seconds / 2 ? 'left' : 'right'}>{time != null && <><b>{stamp}</b>{lines.map((line, i) => <span key={i}>{line}</span>)}</>}</figcaption>
  </figure>
}
