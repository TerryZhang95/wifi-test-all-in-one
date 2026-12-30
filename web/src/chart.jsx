/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { overlay, plot, ratesAt } from './chart.js'
import { format } from './display.jsx'
import { isChinese, runLabel, t } from './i18n.js'
import { directions } from './settings.js'
import './chart.css'
import { DirectionMark, WiFiChart } from './wifi-chart.jsx'
import { metrics, plotBounds, recordDashes, runDescription, tickLabels, uploadDash } from './wifi-chart-model.js'
import { canTimeline } from './wifi-series.js'

const label = value => Number(value.toPrecision(4)).toString()

const directionLabel = (direction, native = true) =>
  directions[direction] + (native && direction === 'upload' ? t(' (sender)', '（发送端）') : '')

const recordColor = index => `var(--series-${index + 1})`

export function ComparisonChart({ records }) {
  const { spec } = records[0]
  const [run, setRun] = useState(1)
  const [direction, setDirection] = useState(spec.direction === 'both' ? 'download' : spec.direction)
  const data = overlay(records, direction, run)
  return <section class="overlay" aria-label={t('Compare curves', '对比曲线')}>
    <div class="overlay-controls">
      <label>{t('Direction', '方向')}<select value={direction} onChange={e => setDirection(e.target.value)}>
        {['download', 'upload'].filter(d => d === spec.direction || spec.direction === 'both').map(d =>
          <option key={d} value={d}>{directionLabel(d)}</option>)}
      </select></label>
      <label>{t('Run', '轮次')}<select value={run} onChange={e => setRun(Number(e.target.value))}>
        {Array.from({ length: spec.runs }, (_, n) => <option key={n} value={n + 1}>{isChinese() ? runLabel(n + 1) : n + 1}</option>)}
      </select></label>
    </div>
    <div class="print-chart-key">{directionLabel(direction)} · {runLabel(run)}</div>
    <div class="overlay-key">
      {records.map((r, index) => <span key={r.id} title={r.fileName}>
        <svg width="28" height="10" aria-hidden="true">
          <path d="M1 5h26" stroke={recordColor(index)} stroke-width="2.5" stroke-dasharray={recordDashes[index]} />
        </svg>
        <b>#{index + 1}</b>
        <span>{index === 0 && t('Baseline · ', '基准 · ')}{r.note || r.fileName}
          {!data.segments.some(s => s.index === index) && t(' · No samples', ' · 无样本')}
        </span>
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
    <div class="chart-key">
      {['download', 'upload'].filter(dir => dir === spec.direction || spec.direction === 'both').map(dir =>
        <span key={dir} class={dir} style={{ '--trace': metrics[dir].color }}>
          <DirectionMark direction={dir} />{directionLabel(dir, native)}
        </span>)}
      <span class="print-chart-key">{runLabel(current)}</span>
      {latest > 1 && <select aria-label={t('Chart run', '图表轮次')} value={current} onChange={e => setSelected(Number(e.target.value))}>
        {Array.from({ length: latest }, (_, i) => <option key={i} value={i + 1}>{runLabel(i + 1)}</option>)}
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
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(160, entry.contentRect.width)))
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => setTime(null), [run, segments.length === 0])
  const ticks = tickLabels(0, ceiling, 4)
  const { left, right, columns } = plotBounds(width, seconds, ticks)
  const bottom = 172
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
    reading = `${label(time)} s · ${directions.download} ${format(download)} · ${directions.upload} ${format(upload)} Mbps`
  }
  if (count && time != null && points.length > 0) {
    reading = label(time) + ' s · ' + Array.from({ length: count }, (_, i) => {
      const p = segments.find(s => s.index === i && s.points.some(contains))?.points.find(contains)
      return '#' + (i + 1) + ' ' + format(p?.mbps)
    }).join(' · ') + ' Mbps'
  }
  function point(e) {
    const clientX = e.clientX - e.currentTarget.getBoundingClientRect().left
    setTime(clientX >= left && clientX <= right ? (clientX - left) / (right - left) * seconds : null)
  }
  if (reading) reading = runLabel(run) + ' · ' + (count ? directions[segments[0].direction] + ' · ' : '') + reading
  return <figure ref={container} class="speed-chart" aria-label={t('Throughput over time', '吞吐量曲线')}
    style={{ '--axis-space': Math.max(left, width - right) + 'px' }}>
    {children}
    <svg role="img" aria-label={runDescription(run)} viewBox={`0 0 ${width} 200`}
      onPointerMove={point} onPointerDown={point} onPointerLeave={e => { if (e.pointerType !== 'touch') setTime(null) }}>
      <text x={left - 7} y="16" class="axis-unit" text-anchor="end">Mbps</text>
      {ticks.map((tick, i) => {
        const v = ceiling * i / 4
        return <g key={i}>
          <line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke={i ? 'var(--line)' : 'var(--edge)'} />
          <text text-anchor="end" x={left - 7} y={y(v) + 4}>{tick}</text>
        </g>
      })}
      {Array.from({ length: columns + 1 }, (_, i) => {
        const t = seconds * i / columns
        return <text key={i} text-anchor="middle" x={x(t)} y={192}>{Number(t.toFixed(1))} s</text>
      })}
      {segments.map(({ direction, points, index }, i) => {
        const color = count ? recordColor(index) : metrics[direction].color
        const a = points[0], b = points.at(-1)
        const path = 'M' + x(a.from) + ' ' + y(a.mbps) + points.map(p =>
          ' L' + x((p.from + p.to) / 2) + ' ' + y(p.mbps)).join('') + ' L' + x(b.to) + ' ' + y(b.mbps)
        const dashed = !count && direction === 'upload'
        return <g key={i} fill={color} data-direction={direction}>
          {dashed && <path d={path} stroke="var(--surface)" stroke-dasharray="10 4" stroke-dashoffset="1" stroke-width="5" fill="none" />}
          <path d={path} stroke={color} stroke-dasharray={dashed ? uploadDash : recordDashes[index]} stroke-width="2.5" fill="none" stroke-linejoin="round" />
          {dashed ? <rect x={x(b.to) - 3} y={y(b.mbps) - 3} width="6" height="6" fill="var(--surface)" stroke={color} stroke-width="2" />
            : <circle cx={x(b.to)} cy={y(b.mbps)} r="3" />}
        </g>
      })}
      {!segments.length && <text class="no-samples" x={(left + right) / 2} y="86" text-anchor="middle">{t('No samples yet', '暂无样本')}</text>}
      {reading && <line class="plot-cursor" x1={x(time)} x2={x(time)} y1="28" y2={bottom} />}
    </svg>
    {points.length > 0 && <input class="chart-cursor" type="range" aria-label={t('Inspect chart samples', '查看图表采样值')}
      min="0" max={steps.length - 1} value={Math.max(0, steps.indexOf(time))} aria-valuetext={reading || t('First sample', '首个样本')}
      onFocus={() => setTime(steps[0])} onBlur={() => setTime(null)}
      onInput={e => setTime(steps[Number(e.target.value)])} />}
    {points.length > 0 && <figcaption class={time > seconds / 2 ? 'left' : 'right'}>{reading}</figcaption>}
  </figure>
}
