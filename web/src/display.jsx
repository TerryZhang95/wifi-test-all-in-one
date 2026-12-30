/** @jsxImportSource preact */
import { dialValue, gaugeMax } from './gauge.js'

const icons = {
  download: 'M12 3v14m-6-6 6 6 6-6M5 21h14',
  upload: 'M12 17V3m-6 6 6-6 6 6M5 21h14',
  latency: 'M2 12h4l4-9 4 18 4-9h4',
  jitter: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  server: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h1m-1 10h1',
  play: 'M6 4v16l14-8Z',
  cancel: 'M5 5h14v14H5Z',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z',
  retry: 'M4 5v6h6M4 11a8.3 8.3 0 1 1 1.8 6',
}

export function Icon({ name }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill={['play', 'cancel'].includes(name) ? 'currentColor' : 'none'}
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d={icons[name]} />
  </svg>
}

export function format(value) {
  if (value == null) return '—'
  return value.toFixed(value >= 1000 ? 0 : value >= 10 ? 1 : 2)
}

export function Gauge({ status, speed, missing = false }) {
  const reading = missing ? '—' : format(speed ?? 0)
  const value = missing ? 0 : dialValue(Number(reading))
  const fraction = value / gaugeMax
  const arc = 'M 52.92 293.34 A 160 160 0 1 1 347.08 293.34'
  return <section class="dial" aria-label="Speed test">
    <svg viewBox="-14 0 428 322" role="meter" aria-label="Throughput in Mbps"
      aria-valuemin="0" aria-valuemax={gaugeMax} aria-valuenow={value} aria-valuetext={missing ? 'No reading' : `${reading} Mbps`}>
      <defs>
        <linearGradient id="spectrum">
          <stop stop-color="#14caca" /><stop offset=".48" stop-color="#3575ff" /><stop offset="1" stop-color="#8951ed" />
        </linearGradient>
      </defs>
      <g fill="none" stroke-linecap="round" stroke-width="13">
        <path d={arc} stroke="#e8edfb" />
        <path d={arc} stroke="url(#spectrum)" pathLength="1" stroke-dasharray={`${fraction} 1`}
          stroke-dashoffset="0" opacity={fraction === 0 ? 0 : 1} />
      </g>
      {[0, 1, 2, 3, 4, 5].map(i => {
        const angle = (i - 2.5) * 45.12 * Math.PI / 180
        return <text key={i} x={200 + 191 * Math.sin(angle)} y={230 - 191 * Math.cos(angle)}
          text-anchor="middle" dominant-baseline="central">{i * gaugeMax / 5}</text>
      })}
      {Array.from({ length: 51 }, (_, i) => <path key={i}
        transform={`rotate(${(i - 25) * 4.512} 200 230)`} d={i % 5 ? 'M200 90v5' : 'M200 90v10'}
        stroke={i % 5 ? '#cad4eb' : '#8d9dc2'} stroke-width="2" stroke-linecap="round" />)}
    </svg>
    <div class="readout">
      <span class="status" role="status">{status}</span>
      <strong class={speed >= 100 ? 'compact' : ''}>{reading}</strong>
      <span>Mbps</span>
    </div>
  </section>
}
