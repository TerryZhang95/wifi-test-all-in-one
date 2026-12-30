/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { format } from './display.jsx'
import { wifiSeries } from './wifi-series.js'
import { directions, inspect, inspectionStops, metrics, radio, scale } from './wifi-chart-model.js'
import './wifi-chart.css'

const phaseNames = { pause: 'Pause', latency: 'Idle RTT', warmup: 'Warm-up', starting: 'Connecting' }
const number = n => Number(n.toPrecision(4)).toString()
const timeLabel = n => +n.toFixed(2) + ' s'

function Axis({ keys, low, high, x, side, top, height, label, ticks }) {
  const left = side === 'left'
  const edge = x(left ? 0 : 1) + (left ? -7 : 7)
  const color = metrics[keys[0]].color
  return <g class="wifi-axis">
    <text x={edge} y={top - 11} text-anchor={left ? 'end' : 'start'} style={{ fill: color }}>{label}</text>
    {Array.from({ length: ticks + 1 }, (_, i) =>
      <text key={i} x={edge} y={top + height * (1 - i / ticks) + 4} text-anchor={left ? 'end' : 'start'}>
        {number(low + (high - low) * i / ticks)}
      </text>)}
  </g>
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
    {dashed && <path d={d} stroke="white" stroke-width="4.5" stroke-dasharray="10 5" stroke-dashoffset="1" />}
    <path d={d} stroke-width={rate ? 2.4 : 1.9} stroke-dasharray={dashed ? '8 7' : undefined} stroke-linejoin="round" />
    {dashed ? <rect x={cx - 2.5} y={cy - 2.5} width="5" height="5" fill="white" stroke-width="1.8" />
      : <circle cx={cx} cy={cy} r="2.5" fill={color} />}
  </g>
}

function Panel({ segments, top, height, ticks, left, right, x, seconds }) {
  const visible = segments.filter(s => left.includes(s.metric) || right.includes(s.metric))
  const edge = t => x(t * seconds)
  return <g>
    {Array.from({ length: ticks + 1 }, (_, i) => {
      const y = top + height * i / ticks
      return <line key={i} x1={edge(0)} x2={edge(1)} y1={y} y2={y} stroke="#dce4f1" />
    })}
    {[left, right].map((keys, side) => {
      if (!keys.length) return null
      const [low, high] = scale(visible, keys)
      const y = v => top + height * (high - v) / (high - low)
      return <g key={side}>
        <Axis keys={keys} low={low} high={high} x={edge} top={top} height={height} ticks={ticks}
          label={metrics[keys[0]].unit} side={side ? 'right' : 'left'} />
        {visible.filter(s => keys.includes(s.metric)).map((s, i) =>
          <Trace key={i} segment={s} x={x} y={y} />)}
      </g>
    })}
  </g>
}

function StageBand({ phases, x }) {
  return <g class="stage-band">
    {phases.map(({ phase, direction, run, from, to }, i) => {
      const width = x(to) - x(from)
      if (width <= 0) return null
      const measuring = phase === 'running' && metrics[direction]
      const color = measuring ? metrics[direction].color : '#74829e'
      const name = measuring ? (direction === 'upload' ? '↑' : '↓') + run : phaseNames[phase]
      return <g key={i}>
        <rect x={x(from)} y="5" width={width} height="15" rx="2" fill={color} opacity=".13" />
        {name && width >= (measuring ? 17 : name.length * 7) &&
          <text x={x(from) + width / 2} y="16" text-anchor="middle" style={{ fill: color }}>{name}</text>}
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
    else if (directions.includes(row.direction)) {
      text.push(metrics[row.direction].name + (enabled[row.direction] ? ' ' + format(row.mbps) + ' Mbps' : ''))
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
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, entry.contentRect.width)))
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
  const top = timeline ? 42 : 26
  const secondaryTop = main ? top + 178 : top
  const bottom = extra ? secondaryTop + (main ? 84 : 144) : top + 144
  const x = t => 46 + (width - 92) * t / seconds
  const columns = width < 350 ? 2 : 4
  const stops = inspectionStops(segments)
  const index = Math.max(0, stops.findLastIndex(t => t <= time))
  const lines = readout(data, time, timeline, spec.direction, enabled)
  const reading = time == null ? '' : [timeLabel(time), ...lines].join(' · ')
  function move(event) {
    const pos = event.clientX - event.currentTarget.getBoundingClientRect().left
    if (!stops.length || pos < x(0) - 3 || pos > x(seconds) + 3) return setTime(null)
    const hovered = (pos - x(0)) / (width - 92) * seconds
    const nearest = stops.reduce((a, b) => Math.abs(b - hovered) < Math.abs(a - hovered) ? b : a)
    setTime(Math.abs(x(nearest) - pos) <= 3 ? nearest : Math.max(0, Math.min(seconds, hovered)))
  }
  return <figure class="speed-chart wifi-chart" ref={container} aria-label="Throughput over time">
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
        style={{ '--line': metrics[key].color }} data-key={key}
        onClick={() => setEnabled(prev => ({ ...prev, [key]: !prev[key] }))}>
        {metrics[key].name}
      </button>)}
    </div>
    <svg role="img" aria-label={timeline ? 'Timeline of all runs' : 'Run ' + run + ' throughput in Mbps over measured seconds'}
      viewBox={`0 0 ${width} ${bottom + 28}`} onPointerDown={move} onPointerMove={move}
      onPointerLeave={e => { if (e.pointerType !== 'touch') setTime(null) }}>
      {timeline && <StageBand phases={data.phases} x={x} />}
      {main && <Panel {...{ segments, x, seconds, left, right, top }} height={144} ticks={4} />}
      {extra && <Panel {...{ segments, x, seconds }} top={secondaryTop} height={main ? 84 : 144} ticks={main ? 2 : 4}
        left={enabled.snr ? ['snr'] : []} right={enabled.txRate ? ['txRate'] : []} />}
      {Array.from({ length: columns + 1 }, (_, i) => <text key={i} text-anchor="middle"
        x={x(i / columns * seconds)} y={bottom + 19}>{timeLabel(i / columns * seconds)}</text>)}
      {!segments.length && <text class="no-samples" text-anchor="middle" x={width / 2} y={top + 74}>
        {visible.length ? 'No samples yet' : 'Select a metric'}
      </text>}
      {time != null && <line x1={x(time)} x2={x(time)} y1={top} y2={bottom} stroke="#536589" stroke-dasharray="3 3" />}
    </svg>
    {segments.length > 0 && <input class="chart-cursor" type="range" aria-label="Inspect chart samples"
      min="0" max={stops.length - 1} value={index} aria-valuetext={reading || 'First sample'}
      onFocus={() => setTime(stops[0])} onBlur={() => setTime(null)}
      onInput={e => setTime(stops[e.target.value])} />}
    <figcaption class={time > seconds / 2 ? 'left' : 'right'}>{time != null && <><b>{timeLabel(time)}</b>{lines.map((line, i) => <span key={i}>{line}</span>)}</>}</figcaption>
  </figure>
}
