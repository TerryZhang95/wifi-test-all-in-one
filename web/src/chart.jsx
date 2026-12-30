/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { overlay, plot, ratesAt } from './chart.js'
import { format } from './display.jsx'
import { directions } from './settings.js'
import './chart.css'
import { WiFiChart } from './wifi-chart.jsx'
import { canTimeline } from './wifi-series.js'

const label = value => Number(value.toPrecision(4)).toString()

const colors = ['#2365dc', '#7842cd', '#00816e', '#bd5613']
const patterns = ['', '8 3', '2 4', '9 4 2 4']

export function ComparisonChart({ records }) {
  const { spec } = records[0]
  const [run, setRun] = useState(1)
  const [direction, setDirection] = useState(spec.direction === 'both' ? 'download' : spec.direction)
  const data = overlay(records, direction, run)
  return <section class="overlay" aria-label="Compare curves">
    <div class="overlay-controls">
      <label>Direction<select value={direction} onChange={e => setDirection(e.target.value)}>
        {['download', 'upload'].filter(d => d === spec.direction || spec.direction === 'both').map(d =>
          <option key={d} value={d}>{directions[d]}{d === 'upload' && ' (sender)'}</option>)}
      </select></label>
      <label>Run<select value={run} onChange={e => setRun(Number(e.target.value))}>
        {Array.from({ length: spec.runs }, (_, n) => <option key={n} value={n + 1}>{n + 1}</option>)}
      </select></label>
    </div>
    <div class="overlay-key">
      {records.map((r, index) => <span key={r.id} title={r.fileName}>
        <svg width="28" height="10" aria-hidden="true">
          <path d="M1 5h26" stroke={colors[index]} stroke-width="3" stroke-dasharray={patterns[index]} />
        </svg>
        <b>#{index + 1}</b> {r.note || r.fileName}
        {!data.segments.some(s => s.index === index) && ' · No samples'}
      </span>)}
    </div>
    <Plot key={direction + run} data={data} run={run} count={records.length} />
  </section>
}

export function SpeedChart(props) {
  const { native, task } = props
  if (native && task && (task.phase === 'idle' || canTimeline(task))) return <WiFiChart task={task} />
  return <LegacySpeedChart {...props} />
}

function LegacySpeedChart({ spec, samples, run, native = false }) {
  const series = samples ?? []
  const latest = Math.max(1, run ?? 0, series.at(-1)?.run ?? 0)
  const [selected, setSelected] = useState(null)
  useEffect(() => { setSelected(null) }, [latest, series.length === 0])
  const current = Math.min(selected || latest, latest)
  const paired = native && spec.direction === 'both'
  return <Plot data={plot(spec, series, current, native)} run={current} paired={paired}>
    <div class={paired ? 'chart-key paired' : 'chart-key'}>
      {['download', 'upload'].filter(dir => dir === spec.direction || spec.direction === 'both').map(dir =>
        <span key={dir} class={dir}>{directions[dir]}{native && dir === 'upload' && ' (sender)'}</span>)}
      {latest > 1 && <select aria-label="Chart run" value={current} onChange={e => setSelected(Number(e.target.value))}>
        {Array.from({ length: latest }, (_, i) => <option key={i} value={i + 1}>Run {i + 1}</option>)}
      </select>}
    </div>
  </Plot>
}

function Plot({ data, run, count, paired, children }) {
  const { segments, seconds, ceiling } = data
  const [time, setTime] = useState(null)
  const [width, setWidth] = useState(450)
  const container = useRef()
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, entry.contentRect.width)))
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => setTime(null), [run, segments.length === 0])
  const left = 46, right = width - 24, bottom = 166
  const x = t => left + (right - left) * t / seconds
  const y = v => bottom - v / ceiling * 144
  const points = segments.flatMap(s => s.points).sort((a, b) => a.from - b.from)
  // Overlapping curves share one keyboard stop per second. Don't skip missing
  // seconds or add duplicate stops as upload samples arrive after download.
  const measured = paired ? points.reduce((end, p) => Math.max(end, p.to), 0) : seconds
  const steps = count || paired ? Array.from({ length: Math.max(1, Math.min(30, Math.round(measured))) }, (_, i) => i + .5)
    : points.map(p => (p.from + p.to) / 2)
  const contains = p => time >= p.from && time <= p.to
  const hit = time == null ? null : points.find(contains)
  let reading = hit && `${directions[hit.direction]} · ${label(hit.from)}–${label(hit.to)} s · ${format(hit.mbps)} Mbps`
  const inspectPair = paired && time != null && time >= 0 && time <= seconds && points.length > 0
  if (inspectPair) {
    const { download, upload } = ratesAt(points, time, seconds)
    reading = `${label(time)} s · Download ${format(download)} · Upload ${format(upload)} Mbps`
  }
  if (count && hit) {
    reading = label(time) + ' s · ' + Array.from({ length: count }, (_, i) => {
      const p = segments.find(s => s.index === i && s.points.some(contains))?.points.find(contains)
      return '#' + (i + 1) + ' ' + format(p?.mbps)
    }).join(' · ') + ' Mbps'
  }
  function point(e) {
    const clientX = e.clientX - e.currentTarget.getBoundingClientRect().left
    setTime((clientX - left) / (right - left) * seconds)
  }
  return <figure ref={container} class="speed-chart" aria-label="Throughput over time">
    {children}
    <svg role="img" aria-label={'Run ' + run + ' throughput in Mbps over measured seconds'} viewBox={`0 0 ${width} 196`}
      onPointerMove={point} onPointerDown={point} onPointerLeave={() => setTime(null)}>
      <text x="0" y="10">Mbps</text>
      {[0, 1, 2, 3, 4].map(i => {
        const v = ceiling * i / 4
        const t = seconds * i / 4
        return <g key={i}>
          <line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke="#dfe6f5" />
          <text text-anchor="end" x={left - 7} y={y(v) + 4}>{label(v)}</text>
          <text text-anchor="middle" x={x(t)} y={185}>{Number(t.toFixed(1))} s</text>
        </g>
      })}
      {segments.map(({ direction, points, index }, i) => {
        const color = colors[index ?? (direction === 'download' ? 0 : 1)]
        const a = points[0], b = points.at(-1)
        const path = 'M' + x(a.from) + ' ' + y(a.mbps) + points.map(p =>
          ' L' + x((p.from + p.to) / 2) + ' ' + y(p.mbps)).join('') + ' L' + x(b.to) + ' ' + y(b.mbps)
        const dashed = paired && direction === 'upload'
        return <g key={i} fill={color} data-direction={direction}>
          {!count && !paired && <path d={path + ' V' + bottom + ' H' + x(a.from) + ' Z'} opacity=".09" />}
          {dashed && <path d={path} stroke="white" stroke-dasharray="10 4" stroke-dashoffset="1" stroke-width="5" fill="none" />}
          <path d={path} stroke={color} stroke-dasharray={dashed ? '8 6' : patterns[index]} stroke-width="2.4" fill="none" stroke-linejoin="round" />
          {dashed ? <rect x={x(b.to) - 3} y={y(b.mbps) - 3} width="6" height="6" fill="white" stroke={color} stroke-width="2" />
            : <circle cx={x(b.to)} cy={y(b.mbps)} r="3.2" />}
        </g>
      })}
      {!segments.length && <text x={(left + right) / 2} y="98" text-anchor="middle">No samples yet</text>}
      {(inspectPair || hit) && <line x1={x(time)} x2={x(time)} y1="22" y2={bottom} stroke="#536589" stroke-dasharray="3 3" />}
    </svg>
    {points.length > 0 && <input class="chart-cursor" type="range" aria-label="Inspect chart samples"
      min="0" max={steps.length - 1} value={Math.max(0, steps.indexOf(time))} aria-valuetext={reading || 'First sample'}
      onFocus={() => setTime(steps[0])} onBlur={() => setTime(null)}
      onInput={e => setTime(steps[Number(e.target.value)])} />}
    {points.length > 0 && <figcaption>{reading}</figcaption>}
  </figure>
}
