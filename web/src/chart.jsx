/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { plot } from './chart.js'
import { format } from './display.jsx'
import { directions } from './settings.js'
import './chart.css'

const label = value => Number(value.toPrecision(4)).toString()

export function SpeedChart({ spec, samples, run, native = false }) {
  const series = samples ?? []
  const latest = Math.max(1, run ?? 0, series.at(-1)?.run ?? 0)
  const [selected, setSelected] = useState(null)
  const [time, setTime] = useState(null)
  const [width, setWidth] = useState(450)
  const container = useRef()
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, entry.contentRect.width)))
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { setSelected(null); setTime(null) }, [latest, series.length === 0])
  const current = Math.min(selected || latest, latest)
  const { segments, seconds, ceiling } = plot(spec, series, current)
  const left = 46, right = width - 24, bottom = 166
  const x = t => left + (right - left) * t / seconds
  const y = v => bottom - v / ceiling * 144
  const points = segments.flatMap(s => s.points)
  const hit = time == null ? null : points.find(p => time >= p.from && time <= p.to)
  const reading = hit && `${directions[hit.direction]} · ${label(hit.from)}–${label(hit.to)} s · ${format(hit.mbps)} Mbps`
  const color = dir => dir === 'download' ? '#2365dc' : '#7842cd'
  function point(e) {
    const clientX = e.clientX - e.currentTarget.getBoundingClientRect().left
    setTime((clientX - left) / (right - left) * seconds)
  }
  return <figure ref={container} class="speed-chart" aria-label="Throughput over time">
    <div class="chart-key">
      {['download', 'upload'].filter(dir => dir === spec.direction || spec.direction === 'both').map(dir =>
        <span key={dir} class={dir}>{directions[dir]}{native && dir === 'upload' && ' (sender)'}</span>)}
      {latest > 1 && <select aria-label="Chart run" value={current} onChange={e => setSelected(Number(e.target.value))}>
        {Array.from({ length: latest }, (_, i) => <option key={i} value={i + 1}>Run {i + 1}</option>)}
      </select>}
    </div>
    <svg role="img" aria-label={'Run ' + current + ' throughput in Mbps over measured seconds'} viewBox={`0 0 ${width} 196`}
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
      {segments.map(({ direction, points }, i) => {
        const a = points[0], b = points.at(-1)
        const path = 'M' + x(a.from) + ' ' + y(a.mbps) + points.map(p =>
          ' L' + x((p.from + p.to) / 2) + ' ' + y(p.mbps)).join('') + ' L' + x(b.to) + ' ' + y(b.mbps)
        return <g key={i} fill={color(direction)}>
          <path d={path + ' V' + bottom + ' H' + x(a.from) + ' Z'} opacity=".09" />
          <path d={path} stroke={color(direction)} stroke-width="2.4" fill="none" stroke-linejoin="round" />
          <circle cx={x(b.to)} cy={y(b.mbps)} r="3.2" />
        </g>
      })}
      {!segments.length && <text x={(left + right) / 2} y="98" text-anchor="middle">No samples yet</text>}
      {hit && <line x1={x(time)} x2={x(time)} y1="22" y2={bottom} stroke="#536589" stroke-dasharray="3 3" />}
    </svg>
    {points.length > 0 && <input class="chart-cursor" type="range" aria-label="Inspect chart samples"
      min="0" max={points.length - 1} value={Math.max(0, points.indexOf(hit))} aria-valuetext={reading || 'First sample'}
      onFocus={() => setTime(points[0].from)} onBlur={() => setTime(null)}
      onInput={e => {
        const sample = points[Number(e.target.value)]
        setTime((sample.from + sample.to) / 2)
      }} />}
    <figcaption>{reading || 'Measured time · Warm-up and pauses excluded'}</figcaption>
  </figure>
}
