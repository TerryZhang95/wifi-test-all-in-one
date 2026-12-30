/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { overlay, plot } from './chart.js'
import { format } from './display.jsx'
import { directions } from './settings.js'
import './chart.css'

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

export function SpeedChart({ spec, samples, run, native = false }) {
  const series = samples ?? []
  const latest = Math.max(1, run ?? 0, series.at(-1)?.run ?? 0)
  const [selected, setSelected] = useState(null)
  useEffect(() => { setSelected(null) }, [latest, series.length === 0])
  const current = Math.min(selected || latest, latest)
  return <Plot data={plot(spec, series, current)} run={current}>
    <div class="chart-key">
      {['download', 'upload'].filter(dir => dir === spec.direction || spec.direction === 'both').map(dir =>
        <span key={dir} class={dir}>{directions[dir]}{native && dir === 'upload' && ' (sender)'}</span>)}
      {latest > 1 && <select aria-label="Chart run" value={current} onChange={e => setSelected(Number(e.target.value))}>
        {Array.from({ length: latest }, (_, i) => <option key={i} value={i + 1}>Run {i + 1}</option>)}
      </select>}
    </div>
  </Plot>
}

function Plot({ data, run, count, children }) {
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
  // Multiple tests overlap. Give keyboard users one stop per measured second.
  const steps = count ? Array.from({ length: Math.max(1, Math.min(30, Math.round(seconds))) }, (_, i) => i + .5)
    : points.map(p => (p.from + p.to) / 2)
  const contains = p => time >= p.from && time <= p.to
  const hit = time == null ? null : points.find(contains)
  let reading = hit && `${directions[hit.direction]} · ${label(hit.from)}–${label(hit.to)} s · ${format(hit.mbps)} Mbps`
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
        return <g key={i} fill={color}>
          {!count && <path d={path + ' V' + bottom + ' H' + x(a.from) + ' Z'} opacity=".09" />}
          <path d={path} stroke={color} stroke-dasharray={patterns[index]} stroke-width="2.4" fill="none" stroke-linejoin="round" />
          <circle cx={x(b.to)} cy={y(b.mbps)} r="3.2" />
        </g>
      })}
      {!segments.length && <text x={(left + right) / 2} y="98" text-anchor="middle">No samples yet</text>}
      {hit && <line x1={x(time)} x2={x(time)} y1="22" y2={bottom} stroke="#536589" stroke-dasharray="3 3" />}
    </svg>
    {points.length > 0 && <input class="chart-cursor" type="range" aria-label="Inspect chart samples"
      min="0" max={steps.length - 1} value={Math.max(0, steps.indexOf(time))} aria-valuetext={reading || 'First sample'}
      onFocus={() => setTime(steps[0])} onBlur={() => setTime(null)}
      onInput={e => setTime(steps[Number(e.target.value)])} />}
    <figcaption>{reading || 'Measured time · Warm-up and pauses excluded'}</figcaption>
  </figure>
}
