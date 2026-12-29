/** @jsxImportSource preact */
import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { dialValue, gaugeMax } from './gauge.js'
import { Advanced } from './advanced.jsx'
import { defaults } from './settings.js'
import { medians } from './measure.js'
import logo from './wifi.svg'
import './style.css'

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

function Icon({ name }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill={['play', 'cancel'].includes(name) ? 'currentColor' : 'none'}
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d={icons[name]} />
  </svg>
}

const labels = { download: 'Download', upload: 'Upload', latency: 'Latency', jitter: 'Jitter' }
const phases = { idle: 'Ready', latency: 'Testing latency', download: 'Downloading', upload: 'Uploading',
  pause: 'Paused', complete: 'Complete', error: 'Incomplete', cancelled: 'Cancelled' }

function format(value) {
  if (value == null) return '—'
  return value.toFixed(value >= 1000 ? 0 : value >= 10 ? 1 : 2)
}

function Gauge({ status, speed }) {
  const reading = format(speed ?? 0)
  const value = dialValue(Number(reading))
  const fraction = value / gaugeMax
  const arc = 'M 52.92 293.34 A 160 160 0 1 1 347.08 293.34'
  return <section class="dial" aria-label="Speed test">
    <svg viewBox="-14 0 428 322" role="meter" aria-label="Throughput in Mbps"
      aria-valuemin="0" aria-valuemax={gaugeMax} aria-valuenow={value} aria-valuetext={`${reading} Mbps`}>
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

function Timing({ state, settings }) {
  const [time, setTime] = useState(() => performance.timeOrigin + performance.now())
  useEffect(() => {
    const timer = setInterval(() => setTime(performance.timeOrigin + performance.now()), 100)
    return () => clearInterval(timer)
  }, [])
  const { phase, measuredAt, until, run } = state
  const progress = Math.min(1, Math.max(0, (time - measuredAt) / (settings.duration * 1000)))
  if (phase === 'pause') {
    const remaining = Math.max(0, Math.min(settings.pause, Math.ceil((until - time) / 1000)))
    return <div class="timing">Run {run + 1} of {settings.runs} in {remaining} s</div>
  }
  return <div class="timing">
    {settings.runs > 1 && <span>Run {run} of {settings.runs}</span>}
    {phase !== 'latency' && (measuredAt == null ? (settings.warmup ? 'Warming up…' : 'Starting…')
      : <><progress value={progress} max="1" aria-label={labels[phase] + ' progress'} /> {Math.floor(progress * 100)}%</>)}
  </div>
}

function History({ rows }) {
  return <table>
    <caption>Completed runs</caption>
    <thead><tr><th>Run</th>{Object.entries(labels).map(([key, label]) =>
      <th key={key}>{label}<br />{key === 'download' || key === 'upload' ? 'Mbps' : 'ms'}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}><th scope="row">{i + 1}</th>
      {Object.keys(labels).map(key => <td key={key}>{format(row[key])}</td>)}</tr>)}</tbody>
  </table>
}

function App() {
  const [settings, setSettings] = useState(defaults)
  const [editing, setEditing] = useState(false)
  const [state, setState] = useState({ phase: 'idle' })
  const worker = useRef(null)
  const { phase, results = {}, message, rows = [] } = state
  const running = ['latency', 'download', 'upload', 'pause'].includes(phase)
  const summary = !running && settings.runs > 1 && rows.length > 0
  const speed = ['complete', 'pause'].includes(phase) ? results.download ?? results.upload : state.speed
  const status = phase === 'complete'
    ? (results.download == null ? 'Upload' : 'Download') + (summary ? ' · Median' : ' · Complete')
    : phases[phase]

  function stop(next) {
    worker.current?.terminate()
    worker.current = null
    setState(previous => next.phase === 'complete' ? next :
      { ...next, rows: previous.rows, results: medians(previous.rows ?? []) })
  }

  useEffect(() => {
    function interrupt() {
      if (worker.current) stop({ phase: 'error', message: 'Test interrupted. Keep this tab visible and try again.' })
    }
    function check() { if (document.hidden) interrupt() }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pagehide', interrupt)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pagehide', interrupt)
      worker.current?.terminate()
    }
  }, [])

  function start() {
    if (worker.current || document.hidden) return
    const failure = { phase: 'error', message: 'Cannot run the test. Reload in an up-to-date browser.' }
    try {
      const current = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
      worker.current = current
      setState({ phase: 'latency', run: 1, rows: [] })
      current.onerror = current.onmessageerror = () => {
        if (current === worker.current) stop(failure)
      }
      current.onmessage = ({ data }) => {
        if (current !== worker.current) return
        if (data.phase === 'error' || data.phase === 'complete') stop(data)
        else setState(data)
      }
      current.postMessage(Object.freeze({ ...settings }))
    } catch {
      stop(failure)
    }
  }

  const action = running ? 'Cancel' : phase === 'idle' ? 'Start' : phase === 'complete' ? 'Test again' : 'Retry'
  return <>
    <header>
      <h1><img src={logo} width="40" height="40" alt="" />WiFi Test</h1>
      <div class="server"><Icon name="server" />{location.host}</div>
      <button class="advanced" disabled={running} aria-haspopup="dialog" onClick={() => setEditing(true)}>
        <Icon name="settings" />Advanced
      </button>
    </header>
    {editing && <Advanced settings={settings} close={() => setEditing(false)} apply={next => {
      setSettings(next)
      if (next !== settings) setState({ phase: 'idle' })
    }} />}
    <article>
      <Gauge status={status} speed={speed} />
      <button onClick={running ? () => stop({ phase: 'cancelled' }) : start}>
        <Icon name={running ? 'cancel' : phase === 'idle' ? 'play' : 'retry'} />{action}
      </button>
      {running && <Timing state={state} settings={settings} />}
      {message && <p role="alert">{message}</p>}
      {summary && <div class="timing">Median of {rows.length} completed {rows.length === 1 ? 'run' : 'runs'}</div>}
      <dl>
        {Object.entries(labels).map(([name, label]) => <div key={name} class={name}>
          <dt><Icon name={name} />{label}</dt>
          <dd>{format(name === phase ? state.speed : results[name])}
            <small>{name === 'download' || name === 'upload' ? 'Mbps' : 'ms'}</small>
          </dd>
        </div>)}
      </dl>
      {settings.runs > 1 && rows.length > 0 && <History rows={rows} />}
    </article>
  </>
}

render(<App />, document.querySelector('main'))
